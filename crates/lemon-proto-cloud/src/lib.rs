use std::error::Error;

pub mod s3;
pub mod webdav;

pub use s3::{S3Config, S3Driver};
pub use webdav::{WebDavConfig, WebDavDriver};

pub(crate) fn format_reqwest_error(err: &reqwest::Error) -> String {
    let mut msg = err.to_string();
    let mut source = err.source();
    while let Some(cause) = source {
        msg.push_str(": ");
        msg.push_str(&cause.to_string());
        source = cause.source();
    }
    msg
}
