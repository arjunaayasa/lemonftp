use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::DateTime;
use lemon_vfs::{join_remote_path, EntryKind, RemoteEntry, RemoteFileSystem, VfsError};
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, CONTENT_TYPE, RANGE};
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use std::pin::Pin;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_util::sync::CancellationToken;
use url::Url;

const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>"#;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebDavConfig {
    pub base_url: String,
    pub username: String,
    pub timeout_secs: u64,
}

impl WebDavConfig {
    pub fn from_host_port(
        host: &str,
        port: u16,
        username: String,
        timeout_secs: u64,
    ) -> Result<Self, VfsError> {
        let trimmed = host.trim();
        if trimmed.is_empty() {
            return Err(VfsError::InvalidInput(
                "WebDAV host URL cannot be empty".to_string(),
            ));
        }

        let base_url = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.trim_end_matches('/').to_string()
        } else {
            let scheme = if port == 80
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

        Url::parse(&base_url)
            .map_err(|err| VfsError::InvalidInput(format!("invalid WebDAV URL: {err}")))?;

        Ok(Self {
            base_url,
            username,
            timeout_secs,
        })
    }
}

fn percent_decode_segment(raw: &str) -> String {
    let mut bytes = Vec::with_capacity(raw.len());
    let raw_bytes = raw.as_bytes();
    let mut i = 0;
    while i < raw_bytes.len() {
        if raw_bytes[i] == b'%' && i + 2 < raw_bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&raw_bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    bytes.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        bytes.push(raw_bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

pub fn parse_propfind_xml(
    xml: &str,
    dir_path: &str,
    base_url_path: &str,
) -> Result<Vec<RemoteEntry>, VfsError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let normalized_base = base_url_path.trim_end_matches('/');
    let normalized_dir = if dir_path.trim().is_empty() {
        "/"
    } else {
        dir_path.trim()
    };
    let expected_self = if normalized_dir == "/" {
        if normalized_base.is_empty() {
            "/".to_string()
        } else {
            normalized_base.to_string()
        }
    } else {
        format!("{normalized_base}{normalized_dir}")
    };
    let expected_self_clean = expected_self.trim_end_matches('/');

    let mut entries = Vec::new();
    let mut in_response = false;
    let mut current_tag = String::new();
    let mut href = String::new();
    let mut is_dir = false;
    let mut size = 0u64;
    let mut modified_unix: Option<i64> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                if tag == "response" {
                    in_response = true;
                    href.clear();
                    is_dir = false;
                    size = 0;
                    modified_unix = None;
                } else if in_response {
                    if tag == "collection" {
                        is_dir = true;
                    }
                    current_tag = tag;
                }
            }
            Ok(Event::Empty(e)) if in_response => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                if tag == "collection" {
                    is_dir = true;
                }
            }
            Ok(Event::Text(t)) if in_response => {
                let text = t.unescape().map(|s| s.into_owned()).unwrap_or_default();
                match current_tag.as_str() {
                    "href" => href = text,
                    "getcontentlength" => size = text.parse::<u64>().unwrap_or(0),
                    "getlastmodified" => {
                        modified_unix = DateTime::parse_from_rfc2822(&text)
                            .or_else(|_| DateTime::parse_from_rfc3339(&text))
                            .ok()
                            .map(|dt| dt.timestamp());
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                if tag == "response" && in_response {
                    let href_path = Url::parse(&href)
                        .map(|u| u.path().to_string())
                        .unwrap_or_else(|_| href.clone());
                    let decoded_path = percent_decode_segment(&href_path);
                    let clean = decoded_path.trim_end_matches('/');

                    if clean != expected_self_clean && !clean.is_empty() {
                        if let Some(name) = clean.rsplit('/').next().filter(|s| !s.is_empty()) {
                            let kind = if is_dir || href_path.ends_with('/') {
                                EntryKind::Directory
                            } else {
                                EntryKind::File
                            };
                            entries.push(RemoteEntry {
                                path: join_remote_path(normalized_dir, name),
                                name: name.to_string(),
                                kind,
                                size: if kind == EntryKind::Directory {
                                    0
                                } else {
                                    size
                                },
                                modified_unix,
                                mode: Some(if kind == EntryKind::Directory {
                                    0o755
                                } else {
                                    0o644
                                }),
                                owner: Some("webdav".to_string()),
                                link_target: None,
                            });
                        }
                    }
                    in_response = false;
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(VfsError::Connection(format!(
                    "failed to parse WebDAV PROPFIND XML: {err}"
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

pub struct WebDavDriver {
    config: WebDavConfig,
    auth_header: Option<HeaderValue>,
    base_url_path: String,
    client: Client,
}

impl WebDavDriver {
    pub async fn connect(config: WebDavConfig, password: Option<&str>) -> Result<Self, VfsError> {
        let parsed = Url::parse(&config.base_url)
            .map_err(|err| VfsError::InvalidInput(format!("invalid WebDAV URL: {err}")))?;
        let base_url_path = parsed.path().to_string();

        let auth_header = if !config.username.trim().is_empty() {
            let token = BASE64.encode(format!(
                "{}:{}",
                config.username.trim(),
                password.unwrap_or_default()
            ));
            Some(
                HeaderValue::from_str(&format!("Basic {token}"))
                    .map_err(|err| VfsError::InvalidInput(err.to_string()))?,
            )
        } else {
            None
        };

        let client = Client::builder()
            .timeout(Duration::from_secs(config.timeout_secs.max(20)))
            .build()
            .map_err(|err| VfsError::Connection(err.to_string()))?;

        let driver = Self {
            config,
            auth_header,
            base_url_path,
            client,
        };
        driver.list_dir("/").await?;
        Ok(driver)
    }

    fn build_url(&self, remote_path: &str) -> String {
        let clean = remote_path.trim().trim_start_matches('/');
        if clean.is_empty() {
            format!("{}/", self.config.base_url)
        } else {
            let encoded = clean
                .split('/')
                .map(|seg| crate::s3::aws_uri_encode(seg, true))
                .collect::<Vec<_>>()
                .join("/");
            format!("{}/{encoded}", self.config.base_url)
        }
    }

    fn base_headers(&self) -> HeaderMap {
        let mut map = HeaderMap::new();
        if let Some(auth) = &self.auth_header {
            map.insert(AUTHORIZATION, auth.clone());
        }
        map
    }
}

#[async_trait::async_trait]
impl RemoteFileSystem for WebDavDriver {
    async fn pwd(&self) -> Result<String, VfsError> {
        Ok("/".to_string())
    }

    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, VfsError> {
        let method = Method::from_bytes(b"PROPFIND")
            .map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        let mut headers = self.base_headers();
        headers.insert(
            HeaderName::from_static("depth"),
            HeaderValue::from_static("1"),
        );
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/xml; charset=utf-8"),
        );

        let resp = self
            .client
            .request(method, self.build_url(path))
            .headers(headers)
            .body(PROPFIND_BODY)
            .send()
            .await
            .map_err(|err| VfsError::Connection(crate::format_reqwest_error(&err)))?;

        let status = resp.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(VfsError::Authentication(format!(
                "WebDAV authentication failed ({status})"
            )));
        }
        if !status.is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV PROPFIND failed ({status})"
            )));
        }
        let xml = resp
            .text()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        parse_propfind_xml(&xml, path, &self.base_url_path)
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError> {
        let resp = self
            .client
            .head(self.build_url(path))
            .headers(self.base_headers())
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if resp.status().as_u16() == 404 {
            return Err(VfsError::NotFound(path.to_string()));
        }
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV HEAD failed ({})",
                resp.status()
            )));
        }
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
            owner: Some("webdav".to_string()),
            link_target: None,
        })
    }

    async fn mkdir(&self, path: &str) -> Result<(), VfsError> {
        let method =
            Method::from_bytes(b"MKCOL").map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        let resp = self
            .client
            .request(method, self.build_url(path))
            .headers(self.base_headers())
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV MKCOL failed ({})",
                resp.status()
            )));
        }
        Ok(())
    }

    async fn remove_file(&self, path: &str) -> Result<(), VfsError> {
        let resp = self
            .client
            .delete(self.build_url(path))
            .headers(self.base_headers())
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV DELETE failed ({})",
                resp.status()
            )));
        }
        Ok(())
    }

    async fn remove_dir(&self, path: &str) -> Result<(), VfsError> {
        self.remove_file(path).await
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError> {
        let method =
            Method::from_bytes(b"MOVE").map_err(|err| VfsError::InvalidInput(err.to_string()))?;
        let mut headers = self.base_headers();
        let dest = self.build_url(to);
        headers.insert(
            HeaderName::from_static("destination"),
            HeaderValue::from_str(&dest).map_err(|err| VfsError::InvalidInput(err.to_string()))?,
        );
        headers.insert(
            HeaderName::from_static("overwrite"),
            HeaderValue::from_static("T"),
        );

        let resp = self
            .client
            .request(method, self.build_url(from))
            .headers(headers)
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV MOVE failed ({})",
                resp.status()
            )));
        }
        Ok(())
    }

    async fn set_permissions(&self, _path: &str, _mode: u32) -> Result<(), VfsError> {
        Err(VfsError::NotImplemented(
            "POSIX chmod is not supported by WebDAV".to_string(),
        ))
    }

    async fn download_range(
        &self,
        remote_path: &str,
        offset: u64,
        mut writer: Pin<Box<dyn AsyncWrite + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let mut headers = self.base_headers();
        if offset > 0 {
            headers.insert(
                RANGE,
                HeaderValue::from_str(&format!("bytes={offset}-"))
                    .map_err(|err| VfsError::InvalidInput(err.to_string()))?,
            );
        }
        let mut resp = self
            .client
            .get(self.build_url(remote_path))
            .headers(headers)
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV GET failed ({})",
                resp.status()
            )));
        }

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
        let resp = self
            .client
            .put(self.build_url(remote_path))
            .headers(self.base_headers())
            .body(payload)
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        if !resp.status().is_success() {
            return Err(VfsError::Connection(format!(
                "WebDAV PUT failed ({})",
                resp.status()
            )));
        }
        Ok(total)
    }

    async fn keepalive(&self) -> Result<(), VfsError> {
        let _ = self
            .client
            .request(Method::OPTIONS, self.build_url("/"))
            .headers(self.base_headers())
            .send()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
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
    fn parses_webdav_multistatus_propfind_xml() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
        <D:multistatus xmlns:D="DAV:">
          <D:response>
            <D:href>/dav/</D:href>
            <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
          </D:response>
          <D:response>
            <D:href>/dav/docs/</D:href>
            <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
          </D:response>
          <D:response>
            <D:href>/dav/release%20notes.txt</D:href>
            <D:propstat>
              <D:prop>
                <D:resourcetype/>
                <D:getcontentlength>512</D:getcontentlength>
                <D:getlastmodified>Sat, 28 Nov 2026 10:15:00 GMT</D:getlastmodified>
              </D:prop>
            </D:propstat>
          </D:response>
        </D:multistatus>"#;

        let entries = parse_propfind_xml(xml, "/", "/dav").expect("parse webdav");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "docs");
        assert_eq!(entries[0].kind, EntryKind::Directory);
        assert_eq!(entries[1].name, "release notes.txt");
        assert_eq!(entries[1].size, 512);
        assert!(entries[1].modified_unix.is_some());
    }

    #[tokio::test]
    async fn integration_propfind_and_upload_against_local_mock_webdav() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut buf = vec![0u8; 4096];
                let n = sock.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let (status, body) = if first_line.starts_with("PROPFIND") {
                    (
                        "207 Multi-Status",
                        r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response><d:response><d:href>/readme.md</d:href><d:propstat><d:prop><d:getcontentlength>12</d:getcontentlength></d:prop></d:propstat></d:response></d:multistatus>"#,
                    )
                } else {
                    ("201 Created", "")
                };
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });

        let cfg = WebDavConfig::from_host_port(
            &format!("127.0.0.1:{}", addr.port()),
            addr.port(),
            "davuser".to_string(),
            10,
        )
        .expect("cfg");
        let driver = WebDavDriver::connect(cfg, Some("davpass"))
            .await
            .expect("connect");

        let written = driver
            .upload_stream(
                "/test.txt",
                0,
                Box::pin(std::io::Cursor::new(b"hello-webdav".to_vec())),
                CancellationToken::new(),
            )
            .await
            .expect("upload");
        assert_eq!(written, 12);
        let _ = server.await;
    }
}
