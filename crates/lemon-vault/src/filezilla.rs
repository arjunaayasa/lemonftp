use crate::{SaveSiteInput, VaultError};
use base64::Engine;
use lemon_vfs::{AuthMethod, ProtocolKind};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportedFileZillaSite {
    pub site: SaveSiteInput,
    pub secret_password: Option<String>,
}

/// Parses FileZilla sitemanager.xml <Server> elements into LemonFTP profiles and detached secrets.
pub fn parse_filezilla_xml(xml: &str) -> Result<Vec<ImportedFileZillaSite>, VaultError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut results = Vec::new();
    let mut in_server = false;
    let mut current_tag: Option<String> = None;
    let mut pass_base64 = false;

    let mut name = String::new();
    let mut host = String::new();
    let mut port: u16 = 21;
    let mut protocol = ProtocolKind::Ftp;
    let mut username = String::new();
    let mut password: Option<String> = None;
    let mut local_dir: Option<String> = None;
    let mut remote_dir: Option<String> = None;
    let mut passive_mode = true;
    let mut auth_method = AuthMethod::Password;

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if tag == "Server" {
                    in_server = true;
                    name.clear();
                    host.clear();
                    port = 21;
                    protocol = ProtocolKind::Ftp;
                    username.clear();
                    password = None;
                    local_dir = None;
                    remote_dir = None;
                    passive_mode = true;
                    auth_method = AuthMethod::Password;
                } else if in_server {
                    if tag == "Pass" {
                        pass_base64 = e.attributes().flatten().any(|attr| {
                            attr.key.as_ref() == b"encoding"
                                && attr
                                    .unescape_value()
                                    .is_ok_and(|val| val.eq_ignore_ascii_case("base64"))
                        });
                    }
                    current_tag = Some(tag);
                }
            }
            Ok(Event::Text(e)) => {
                if !in_server {
                    continue;
                }
                let Some(tag) = current_tag.as_deref() else {
                    continue;
                };
                let text = e
                    .unescape()
                    .map_err(|err| VaultError::Validation(format!("XML decode error: {err}")))?
                    .into_owned();

                match tag {
                    "Name" => name = text,
                    "Host" => host = text,
                    "Port" => {
                        if let Ok(parsed) = text.parse::<u16>() {
                            port = parsed;
                        }
                    }
                    "Protocol" => {
                        protocol = match text.as_str() {
                            "1" => ProtocolKind::Sftp,
                            "3" => ProtocolKind::FtpsImplicit,
                            "4" => ProtocolKind::FtpsExplicit,
                            _ => ProtocolKind::Ftp,
                        };
                    }
                    "Logontype" => {
                        auth_method = match text.as_str() {
                            "0" => AuthMethod::Anonymous,
                            "5" => AuthMethod::KeyFile,
                            _ => AuthMethod::Password,
                        };
                    }
                    "User" => username = text,
                    "Pass" => {
                        if pass_base64 {
                            if let Ok(bytes) =
                                base64::engine::general_purpose::STANDARD.decode(text.trim())
                            {
                                if let Ok(decoded) = String::from_utf8(bytes) {
                                    password = Some(decoded);
                                }
                            }
                        } else if !text.is_empty() {
                            password = Some(text);
                        }
                    }
                    "LocalDir" if !text.is_empty() => local_dir = Some(text),
                    "RemoteDir" if !text.is_empty() => remote_dir = Some(text),
                    "PasvMode" => {
                        passive_mode = !text.eq_ignore_ascii_case("MODE_ACTIVE");
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if tag == "Server" && in_server {
                    in_server = false;
                    if !host.trim().is_empty() {
                        let resolved_name = if name.trim().is_empty() {
                            host.clone()
                        } else {
                            name.clone()
                        };
                        let resolved_port = if port == 0 {
                            protocol.default_port()
                        } else {
                            port
                        };
                        results.push(ImportedFileZillaSite {
                            site: SaveSiteInput {
                                id: None,
                                name: resolved_name,
                                protocol,
                                host: host.clone(),
                                port: resolved_port,
                                username: username.clone(),
                                auth_method,
                                key_path: None,
                                default_local_dir: local_dir.clone(),
                                default_remote_dir: remote_dir.clone(),
                                max_transfer_workers: 2,
                                passive_mode,
                            },
                            secret_password: password.clone(),
                        });
                    }
                }
                current_tag = None;
                pass_base64 = false;
            }
            Ok(Event::Eof) => break,
            Err(err) => {
                return Err(VaultError::Validation(format!(
                    "FileZilla XML tidak valid: {err}"
                )))
            }
            _ => {}
        }
    }

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_filezilla_sitemanager_xml_with_base64_password() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<FileZilla3 version="3.67.0">
  <Servers>
    <Server>
      <Host>sftp.prod.example</Host>
      <Port>2222</Port>
      <Protocol>1</Protocol>
      <User>deploy</User>
      <Pass encoding="base64">c2VjcmV0MTIz</Pass>
      <Logontype>1</Logontype>
      <Name>Prod Deploy</Name>
      <RemoteDir>/var/www</RemoteDir>
    </Server>
    <Server>
      <Host>ftp.archive.example</Host>
      <Port>21</Port>
      <Protocol>4</Protocol>
      <User>mirror</User>
      <Logontype>0</Logontype>
      <PasvMode>MODE_ACTIVE</PasvMode>
      <Name>Archive Mirror</Name>
    </Server>
  </Servers>
</FileZilla3>"#;

        let parsed = parse_filezilla_xml(xml).expect("parse xml");
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].site.name, "Prod Deploy");
        assert_eq!(parsed[0].site.protocol, ProtocolKind::Sftp);
        assert_eq!(parsed[0].site.port, 2222);
        assert_eq!(parsed[0].secret_password.as_deref(), Some("secret123"));

        assert_eq!(parsed[1].site.protocol, ProtocolKind::FtpsExplicit);
        assert_eq!(parsed[1].site.auth_method, AuthMethod::Anonymous);
        assert!(!parsed[1].site.passive_mode);
    }
}
