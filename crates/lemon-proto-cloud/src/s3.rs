use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use lemon_vfs::{join_remote_path, EntryKind, RemoteEntry, RemoteFileSystem, VfsError};
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, HOST, RANGE};
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::pin::Pin;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_util::sync::CancellationToken;
use url::Url;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: Option<String>,
    pub access_key: String,
    pub timeout_secs: u64,
}

impl S3Config {
    pub fn from_host_port(
        host: &str,
        port: u16,
        access_key: String,
        region_hint: Option<String>,
        timeout_secs: u64,
    ) -> Result<Self, VfsError> {
        let trimmed = host.trim();
        if trimmed.is_empty() {
            return Err(VfsError::InvalidInput(
                "S3 endpoint host cannot be empty".to_string(),
            ));
        }

        let endpoint_raw = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.trim_end_matches('/').to_string()
        } else {
            let scheme = if port == 80
                || port == 9000
                || trimmed.starts_with("127.0.0.1")
                || trimmed.starts_with("localhost")
            {
                "http"
            } else {
                "https"
            };
            let include_port =
                !((scheme == "https" && port == 443) || (scheme == "http" && port == 80));
            if include_port && !trimmed.contains(':') {
                format!("{scheme}://{trimmed}:{port}")
            } else {
                format!("{scheme}://{trimmed}")
            }
        };

        let parsed = Url::parse(&endpoint_raw)
            .map_err(|err| VfsError::InvalidInput(format!("invalid S3 endpoint URL: {err}")))?;

        let path_bucket = parsed
            .path()
            .trim_matches('/')
            .split('/')
            .next()
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let mut base = parsed.clone();
        base.set_path("");
        base.set_query(None);
        base.set_fragment(None);

        let host_str = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
        let region = region_hint
            .filter(|r| !r.trim().is_empty())
            .unwrap_or_else(|| infer_s3_region(&host_str));

        Ok(Self {
            endpoint: base.as_str().trim_end_matches('/').to_string(),
            region,
            bucket: path_bucket,
            access_key,
            timeout_secs,
        })
    }
}

pub fn infer_s3_region(host: &str) -> String {
    if host.contains(".r2.cloudflarestorage.com") {
        return "auto".to_string();
    }
    if let Some(pos) = host.find(".s3.") {
        let rest = &host[pos + 4..];
        if let Some(region) = rest.split('.').next() {
            if !region.is_empty() && region != "amazonaws" {
                return region.to_string();
            }
        }
    }
    "us-east-1".to_string()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Result<Vec<u8>, VfsError> {
    let mut mac = HmacSha256::new_from_slice(key)
        .map_err(|err| VfsError::Connection(format!("hmac init failed: {err}")))?;
    mac.update(data);
    Ok(mac.finalize().into_bytes().to_vec())
}

pub fn aws_uri_encode(input: &str, encode_slash: bool) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let ch = *byte as char;
        let is_unreserved = ch.is_ascii_alphanumeric()
            || matches!(ch, '-' | '_' | '.' | '~')
            || (!encode_slash && ch == '/');
        if is_unreserved {
            out.push(ch);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

pub struct AwsSigV4Params<'a> {
    pub method: &'a str,
    pub url: &'a Url,
    pub query_params: &'a [(String, String)],
    pub extra_headers: &'a [(&'a str, &'a str)],
    pub payload_hash: &'a str,
    pub access_key: &'a str,
    pub secret_key: &'a str,
    pub region: &'a str,
    pub now: DateTime<Utc>,
}

pub fn sign_aws_v4(params: &AwsSigV4Params<'_>) -> Result<HeaderMap, VfsError> {
    let AwsSigV4Params {
        method,
        url,
        query_params,
        extra_headers,
        payload_hash,
        access_key,
        secret_key,
        region,
        now,
    } = *params;
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();

    let host_header = match url.port() {
        Some(port) => format!("{}:{port}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    };

    let mut headers: Vec<(String, String)> = vec![
        ("host".to_string(), host_header.clone()),
        ("x-amz-content-sha256".to_string(), payload_hash.to_string()),
        ("x-amz-date".to_string(), amz_date.clone()),
    ];
    for (k, v) in extra_headers {
        headers.push((k.to_ascii_lowercase(), v.trim().to_string()));
    }
    headers.sort_by(|a, b| a.0.cmp(&b.0));

    let canonical_uri = if url.path().is_empty() {
        "/".to_string()
    } else {
        aws_uri_encode(url.path(), false)
    };

    let mut sorted_query: Vec<(String, String)> = query_params
        .iter()
        .map(|(k, v)| (aws_uri_encode(k, true), aws_uri_encode(v, true)))
        .collect();
    sorted_query.sort();
    let canonical_query = sorted_query
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");

    let canonical_headers = headers
        .iter()
        .map(|(k, v)| format!("{k}:{v}\n"))
        .collect::<String>();
    let signed_headers = headers
        .iter()
        .map(|(k, _)| k.as_str())
        .collect::<Vec<_>>()
        .join(";");

    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );

    let scope = format!("{date_stamp}/{region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{secret_key}").as_bytes(),
        date_stamp.as_bytes(),
    )?;
    let k_region = hmac_sha256(&k_date, region.as_bytes())?;
    let k_service = hmac_sha256(&k_region, b"s3")?;
    let k_signing = hmac_sha256(&k_service, b"aws4_request")?;
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes())?);

    let auth_header = format!(
        "AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    let mut out = HeaderMap::new();
    out.insert(
        HOST,
        HeaderValue::from_str(&host_header)
            .map_err(|err| VfsError::InvalidInput(err.to_string()))?,
    );
    out.insert(
        HeaderName::from_static("x-amz-date"),
        HeaderValue::from_str(&amz_date).map_err(|err| VfsError::InvalidInput(err.to_string()))?,
    );
    out.insert(
        HeaderName::from_static("x-amz-content-sha256"),
        HeaderValue::from_str(payload_hash)
            .map_err(|err| VfsError::InvalidInput(err.to_string()))?,
    );
    for (k, v) in extra_headers {
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        let val =
            HeaderValue::from_str(v).map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        out.insert(name, val);
    }
    out.insert(
        AUTHORIZATION,
        HeaderValue::from_str(&auth_header)
            .map_err(|err| VfsError::InvalidInput(err.to_string()))?,
    );
    Ok(out)
}

pub fn parse_list_buckets_xml(xml: &str) -> Result<Vec<RemoteEntry>, VfsError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut entries = Vec::new();
    let mut in_bucket = false;
    let mut current_tag = String::new();
    let mut name = String::new();
    let mut created: Option<i64> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Bucket" {
                    in_bucket = true;
                    name.clear();
                    created = None;
                } else if in_bucket {
                    current_tag = tag;
                }
            }
            Ok(Event::Text(t)) if in_bucket => {
                let text = t.unescape().map(|s| s.into_owned()).unwrap_or_default();
                if current_tag == "Name" {
                    name = text;
                } else if current_tag == "CreationDate" {
                    created = DateTime::parse_from_rfc3339(&text)
                        .ok()
                        .map(|dt| dt.timestamp());
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Bucket" && in_bucket {
                    if !name.is_empty() {
                        entries.push(RemoteEntry {
                            path: format!("/{name}"),
                            name: name.clone(),
                            kind: EntryKind::Directory,
                            size: 0,
                            modified_unix: created,
                            mode: Some(0o755),
                            owner: Some("s3".to_string()),
                            link_target: None,
                        });
                    }
                    in_bucket = false;
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(VfsError::Connection(format!(
                    "failed to parse S3 bucket list XML: {err}"
                )))
            }
            _ => {}
        }
    }
    entries.sort_by_key(|a| a.name.to_lowercase());
    Ok(entries)
}

pub fn parse_list_objects_v2_xml(
    xml: &str,
    dir_path: &str,
    prefix: &str,
) -> Result<Vec<RemoteEntry>, VfsError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut entries = Vec::new();
    let mut in_contents = false;
    let mut in_prefix = false;
    let mut current_tag = String::new();
    let mut obj_key = String::new();
    let mut obj_size = 0u64;
    let mut obj_mtime: Option<i64> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Contents" {
                    in_contents = true;
                    obj_key.clear();
                    obj_size = 0;
                    obj_mtime = None;
                } else if tag == "CommonPrefixes" {
                    in_prefix = true;
                } else if in_contents || in_prefix {
                    current_tag = tag;
                }
            }
            Ok(Event::Text(t)) => {
                let text = t.unescape().map(|s| s.into_owned()).unwrap_or_default();
                if in_contents {
                    match current_tag.as_str() {
                        "Key" => obj_key = text,
                        "Size" => obj_size = text.parse::<u64>().unwrap_or(0),
                        "LastModified" => {
                            obj_mtime = DateTime::parse_from_rfc3339(&text)
                                .ok()
                                .map(|dt| dt.timestamp());
                        }
                        _ => {}
                    }
                } else if in_prefix && current_tag == "Prefix" {
                    let rel = text
                        .strip_prefix(prefix)
                        .unwrap_or(&text)
                        .trim_end_matches('/');
                    if !rel.is_empty() && !rel.contains('/') {
                        entries.push(RemoteEntry {
                            path: join_remote_path(dir_path, rel),
                            name: rel.to_string(),
                            kind: EntryKind::Directory,
                            size: 0,
                            modified_unix: None,
                            mode: Some(0o755),
                            owner: Some("s3".to_string()),
                            link_target: None,
                        });
                    }
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Contents" && in_contents {
                    let rel = obj_key.strip_prefix(prefix).unwrap_or(&obj_key);
                    if !rel.is_empty() && !rel.ends_with('/') {
                        entries.push(RemoteEntry {
                            path: join_remote_path(dir_path, rel),
                            name: rel.to_string(),
                            kind: EntryKind::File,
                            size: obj_size,
                            modified_unix: obj_mtime,
                            mode: Some(0o644),
                            owner: Some("s3".to_string()),
                            link_target: None,
                        });
                    }
                    in_contents = false;
                } else if tag == "CommonPrefixes" {
                    in_prefix = false;
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(VfsError::Connection(format!(
                    "failed to parse S3 ListObjectsV2 XML: {err}"
                )))
            }
            _ => {}
        }
    }

    entries.sort_by(|a, b| {
        let rank_a = usize::from(a.kind != EntryKind::Directory);
        let rank_b = usize::from(b.kind != EntryKind::Directory);
        rank_a
            .cmp(&rank_b)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub struct S3Driver {
    config: S3Config,
    secret_key: String,
    client: Client,
}

impl S3Driver {
    pub async fn connect(config: S3Config, secret_key: Option<&str>) -> Result<Self, VfsError> {
        let secret = secret_key.unwrap_or_default().to_string();
        let client = Client::builder()
            .timeout(Duration::from_secs(config.timeout_secs.max(20)))
            .build()
            .map_err(|err| VfsError::Connection(err.to_string()))?;

        let driver = Self {
            config,
            secret_key: secret,
            client,
        };
        // Validate credentials and connectivity immediately.
        let initial_dir = driver.pwd().await?;
        driver.list_dir(&initial_dir).await?;
        Ok(driver)
    }

    fn split_bucket_and_key(&self, path: &str) -> Result<(String, String), VfsError> {
        let trimmed = path.trim_matches('/');
        if let Some(bucket) = &self.config.bucket {
            let key = trimmed
                .strip_prefix(bucket.as_str())
                .map(|rest| rest.trim_start_matches('/'))
                .unwrap_or(trimmed);
            return Ok((bucket.clone(), key.to_string()));
        }
        let mut parts = trimmed.splitn(2, '/');
        let bucket = parts.next().filter(|s| !s.is_empty()).ok_or_else(|| {
            VfsError::InvalidInput(
                "select an S3 bucket before performing object operations".to_string(),
            )
        })?;
        let key = parts.next().unwrap_or("").to_string();
        Ok((bucket.to_string(), key))
    }

    async fn send_signed(
        &self,
        method: Method,
        path_suffix: &str,
        query: &[(String, String)],
        extra_headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> Result<reqwest::Response, VfsError> {
        let full_url = if path_suffix.is_empty() || path_suffix == "/" {
            format!("{}/", self.config.endpoint)
        } else {
            format!(
                "{}/{}",
                self.config.endpoint,
                path_suffix.trim_start_matches('/')
            )
        };
        let mut url =
            Url::parse(&full_url).map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        if !query.is_empty() {
            let mut pairs = url.query_pairs_mut();
            for (k, v) in query {
                pairs.append_pair(k, v);
            }
        }

        let payload_hash = sha256_hex(&body);
        let headers = if !self.config.access_key.is_empty() && !self.secret_key.is_empty() {
            sign_aws_v4(&AwsSigV4Params {
                method: method.as_str(),
                url: &url,
                query_params: query,
                extra_headers,
                payload_hash: &payload_hash,
                access_key: &self.config.access_key,
                secret_key: &self.secret_key,
                region: &self.config.region,
                now: Utc::now(),
            })?
        } else {
            let mut map = HeaderMap::new();
            for (k, v) in extra_headers {
                let name = HeaderName::from_bytes(k.as_bytes())
                    .map_err(|err| VfsError::InvalidInput(err.to_string()))?;
                let val = HeaderValue::from_str(v)
                    .map_err(|err| VfsError::InvalidInput(err.to_string()))?;
                map.insert(name, val);
            }
            map
        };

        let resp = self
            .client
            .request(method, url)
            .headers(headers)
            .body(body)
            .send()
            .await
            .map_err(|err| VfsError::Connection(crate::format_reqwest_error(&err)))?;

        let status = resp.status();
        if status.is_success() {
            return Ok(resp);
        }
        let body_text = resp.text().await.unwrap_or_default();
        match status.as_u16() {
            401 | 403 => Err(VfsError::Authentication(format!(
                "S3 access denied ({status}): {body_text}"
            ))),
            404 => Err(VfsError::NotFound(format!(
                "S3 object not found ({status})"
            ))),
            _ => Err(VfsError::Connection(format!(
                "S3 error ({status}): {body_text}"
            ))),
        }
    }
}

#[async_trait::async_trait]
impl RemoteFileSystem for S3Driver {
    async fn pwd(&self) -> Result<String, VfsError> {
        Ok(match &self.config.bucket {
            Some(bucket) => format!("/{bucket}"),
            None => "/".to_string(),
        })
    }

    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, VfsError> {
        let normalized = if path.trim().is_empty() {
            "/"
        } else {
            path.trim()
        };
        if self.config.bucket.is_none() && normalized == "/" {
            let resp = self
                .send_signed(Method::GET, "/", &[], &[], Vec::new())
                .await?;
            let xml = resp
                .text()
                .await
                .map_err(|err| VfsError::Connection(err.to_string()))?;
            return parse_list_buckets_xml(&xml);
        }

        let (bucket, raw_prefix) = self.split_bucket_and_key(normalized)?;
        let prefix = if raw_prefix.is_empty() {
            String::new()
        } else {
            format!("{}/", raw_prefix.trim_end_matches('/'))
        };

        let mut query = vec![
            ("delimiter".to_string(), "/".to_string()),
            ("list-type".to_string(), "2".to_string()),
        ];
        if !prefix.is_empty() {
            query.push(("prefix".to_string(), prefix.clone()));
        }

        let resp = self
            .send_signed(Method::GET, &bucket, &query, &[], Vec::new())
            .await?;
        let xml = resp
            .text()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        parse_list_objects_v2_xml(&xml, normalized, &prefix)
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError> {
        let (bucket, key) = self.split_bucket_and_key(path)?;
        if key.is_empty() {
            return Ok(RemoteEntry {
                name: bucket.clone(),
                path: format!("/{bucket}"),
                kind: EntryKind::Directory,
                size: 0,
                modified_unix: None,
                mode: Some(0o755),
                owner: Some("s3".to_string()),
                link_target: None,
            });
        }

        let resp = self
            .send_signed(
                Method::HEAD,
                &format!("{bucket}/{key}"),
                &[],
                &[],
                Vec::new(),
            )
            .await?;
        let size = resp
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let modified_unix = resp
            .headers()
            .get(reqwest::header::LAST_MODIFIED)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| DateTime::parse_from_rfc2822(s).ok())
            .map(|dt| dt.timestamp());
        let name = path.rsplit('/').next().unwrap_or(path).to_string();

        Ok(RemoteEntry {
            name,
            path: path.to_string(),
            kind: EntryKind::File,
            size,
            modified_unix,
            mode: Some(0o644),
            owner: Some("s3".to_string()),
            link_target: None,
        })
    }

    async fn mkdir(&self, path: &str) -> Result<(), VfsError> {
        let (bucket, key) = self.split_bucket_and_key(path)?;
        if key.is_empty() {
            self.send_signed(Method::PUT, &bucket, &[], &[], Vec::new())
                .await?;
            return Ok(());
        }
        let marker = format!("{bucket}/{}/", key.trim_end_matches('/'));
        self.send_signed(Method::PUT, &marker, &[], &[], Vec::new())
            .await?;
        Ok(())
    }

    async fn remove_file(&self, path: &str) -> Result<(), VfsError> {
        let (bucket, key) = self.split_bucket_and_key(path)?;
        self.send_signed(
            Method::DELETE,
            &format!("{bucket}/{key}"),
            &[],
            &[],
            Vec::new(),
        )
        .await?;
        Ok(())
    }

    async fn remove_dir(&self, path: &str) -> Result<(), VfsError> {
        let (bucket, key) = self.split_bucket_and_key(path)?;
        if key.is_empty() {
            self.send_signed(Method::DELETE, &bucket, &[], &[], Vec::new())
                .await?;
            return Ok(());
        }
        let marker = format!("{bucket}/{}/", key.trim_end_matches('/'));
        self.send_signed(Method::DELETE, &marker, &[], &[], Vec::new())
            .await?;
        Ok(())
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError> {
        let (from_bucket, from_key) = self.split_bucket_and_key(from)?;
        let (to_bucket, to_key) = self.split_bucket_and_key(to)?;
        let copy_source = aws_uri_encode(&format!("/{from_bucket}/{from_key}"), false);
        self.send_signed(
            Method::PUT,
            &format!("{to_bucket}/{to_key}"),
            &[],
            &[("x-amz-copy-source", &copy_source)],
            Vec::new(),
        )
        .await?;
        self.remove_file(from).await
    }

    async fn set_permissions(&self, _path: &str, _mode: u32) -> Result<(), VfsError> {
        Err(VfsError::NotImplemented(
            "POSIX chmod is not applicable to S3 object storage".to_string(),
        ))
    }

    async fn download_range(
        &self,
        remote_path: &str,
        offset: u64,
        mut writer: Pin<Box<dyn AsyncWrite + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let (bucket, key) = self.split_bucket_and_key(remote_path)?;
        let range_val = format!("bytes={offset}-");
        let extra = if offset > 0 {
            vec![(RANGE.as_str(), range_val.as_str())]
        } else {
            Vec::new()
        };
        let mut resp = self
            .send_signed(
                Method::GET,
                &format!("{bucket}/{key}"),
                &[],
                &extra,
                Vec::new(),
            )
            .await?;

        let mut total = 0u64;
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?
        {
            if cancel.is_cancelled() {
                return Err(VfsError::Cancelled);
            }
            writer.write_all(&chunk).await?;
            total += chunk.len() as u64;
        }
        writer.flush().await?;
        Ok(total)
    }

    async fn upload_stream(
        &self,
        remote_path: &str,
        _offset: u64,
        mut reader: Pin<Box<dyn AsyncRead + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let (bucket, key) = self.split_bucket_and_key(remote_path)?;
        let mut payload = Vec::new();
        let mut buf = vec![0u8; 32_768];
        loop {
            if cancel.is_cancelled() {
                return Err(VfsError::Cancelled);
            }
            let n = reader.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            payload.extend_from_slice(&buf[..n]);
        }
        let total = payload.len() as u64;
        self.send_signed(Method::PUT, &format!("{bucket}/{key}"), &[], &[], payload)
            .await?;
        Ok(total)
    }

    async fn keepalive(&self) -> Result<(), VfsError> {
        let _ = self.pwd().await?;
        Ok(())
    }

    async fn disconnect(self: Box<Self>) -> Result<(), VfsError> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parses_s3_list_objects_v2_and_buckets_xml() {
        let buckets_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <Buckets>
                <Bucket><Name>assets</Name><CreationDate>2026-10-01T12:00:00Z</CreationDate></Bucket>
                <Bucket><Name>backups</Name><CreationDate>2026-11-01T08:30:00Z</CreationDate></Bucket>
            </Buckets>
        </ListAllMyBucketsResult>"#;
        let buckets = parse_list_buckets_xml(buckets_xml).expect("parse buckets");
        assert_eq!(buckets.len(), 2);
        assert_eq!(buckets[0].name, "assets");
        assert_eq!(buckets[0].kind, EntryKind::Directory);

        let objects_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <Prefix>releases/</Prefix>
            <CommonPrefixes><Prefix>releases/v1/</Prefix></CommonPrefixes>
            <Contents>
                <Key>releases/app.tar.gz</Key>
                <LastModified>2026-11-28T10:15:00Z</LastModified>
                <Size>4096</Size>
            </Contents>
        </ListBucketResult>"#;
        let entries =
            parse_list_objects_v2_xml(objects_xml, "/assets/releases", "releases/").expect("parse");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "v1");
        assert_eq!(entries[0].kind, EntryKind::Directory);
        assert_eq!(entries[1].name, "app.tar.gz");
        assert_eq!(entries[1].size, 4096);
    }

    #[test]
    fn generates_valid_aws_sigv4_authorization_header() {
        let url = Url::parse("https://s3.amazonaws.com/my-bucket").expect("url");
        let dt = DateTime::parse_from_rfc3339("2026-11-29T00:00:00Z")
            .expect("dt")
            .with_timezone(&Utc);
        let headers = sign_aws_v4(&AwsSigV4Params {
            method: "GET",
            url: &url,
            query_params: &[("list-type".to_string(), "2".to_string())],
            extra_headers: &[],
            payload_hash: &sha256_hex(b""),
            access_key: "AKIAEXAMPLE",
            secret_key: "SECRETEXAMPLE",
            region: "us-east-1",
            now: dt,
        })
        .expect("sign");
        let auth = headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .expect("auth header");
        assert!(auth.starts_with(
            "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261129/us-east-1/s3/aws4_request"
        ));
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        assert!(auth.contains("Signature="));
    }

    #[tokio::test]
    async fn integration_lists_and_downloads_from_local_mock_s3_server() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server = tokio::spawn(async move {
            for _ in 0..3 {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut req_buf = vec![0u8; 4096];
                let n = sock.read(&mut req_buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&req_buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let (status, content_type, body) = if first_line.starts_with("GET / ") {
                    (
                        "200 OK",
                        "application/xml",
                        r#"<ListAllMyBucketsResult><Buckets><Bucket><Name>demo</Name></Bucket></Buckets></ListAllMyBucketsResult>"#,
                    )
                } else if first_line.starts_with("GET /demo/hello.txt") {
                    ("200 OK", "text/plain", "hello-from-s3")
                } else {
                    (
                        "200 OK",
                        "application/xml",
                        r#"<ListBucketResult><Contents><Key>hello.txt</Key><Size>13</Size></Contents></ListBucketResult>"#,
                    )
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });

        let cfg = S3Config::from_host_port(
            &format!("127.0.0.1:{}", addr.port()),
            addr.port(),
            "test-key".to_string(),
            Some("us-east-1".to_string()),
            10,
        )
        .expect("cfg");
        let driver = S3Driver::connect(cfg, Some("test-secret"))
            .await
            .expect("connect");

        let objs = driver.list_dir("/demo").await.expect("list /demo");
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].name, "hello.txt");

        struct VecWriter(std::sync::Arc<std::sync::Mutex<Vec<u8>>>);
        impl AsyncWrite for VecWriter {
            fn poll_write(
                self: Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
                buf: &[u8],
            ) -> std::task::Poll<std::io::Result<usize>> {
                self.0.lock().expect("lock").extend_from_slice(buf);
                std::task::Poll::Ready(Ok(buf.len()))
            }
            fn poll_flush(
                self: Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
            ) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }
            fn poll_shutdown(
                self: Pin<&mut Self>,
                _cx: &mut std::task::Context<'_>,
            ) -> std::task::Poll<std::io::Result<()>> {
                std::task::Poll::Ready(Ok(()))
            }
        }
        let sink = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let n = driver
            .download_range(
                "/demo/hello.txt",
                0,
                Box::pin(VecWriter(std::sync::Arc::clone(&sink))),
                CancellationToken::new(),
            )
            .await
            .expect("download");
        assert_eq!(n, 13);
        assert_eq!(*sink.lock().expect("lock"), b"hello-from-s3");
        let _ = server.await;
    }
}
