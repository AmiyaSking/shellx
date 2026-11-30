//! Import QiZhi AccessClient launcher links.
//!
//! The QiZhi web portal starts `LoaderShell.exe` with
//! `accessclient://<base64(zlib(JSON))>`. The JSON carries the bastion gateway,
//! port, account and a per-session one-time password. ShellX can open the same
//! gateway directly, but the link is the only place the portal exposes those
//! values.
//!
//! The password is a credential: it is returned to `AppState`, written to the
//! OS credential store, and never logged or persisted in connection metadata.

use std::fmt;
use std::io::Read;

use flate2::read::ZlibDecoder;
use serde::Serialize;
use serde_json::Value;

use crate::encoding::base64_decode;
use crate::models::{Connection, Environment};

const PREFIX: &str = "accessclient://";
/// Upper bound after decompression. Real links are a few KiB; this only stops
/// a hostile payload from expanding without limit.
const MAX_PAYLOAD_BYTES: usize = 1024 * 1024;

/// Which ShellX surface should open after the import.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AccessClientApp {
    Sftp,
    Terminal,
}

impl AccessClientApp {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sftp => "sftp",
            Self::Terminal => "terminal",
        }
    }

    pub fn label_zh(self) -> &'static str {
        match self {
            Self::Sftp => "SFTP",
            Self::Terminal => "终端",
        }
    }
}

/// Parsed values from one launcher link.
pub struct AccessClientLink {
    pub app: AccessClientApp,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    /// Display name derived from the portal's target label.
    pub alias: String,
    /// Full target label, used for the connection remark.
    pub target: String,
    /// Conservative environment guess from the target label.
    pub environment: Environment,
}

impl fmt::Debug for AccessClientLink {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AccessClientLink")
            .field("app", &self.app)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &"<redacted>")
            .field("alias", &self.alias)
            .field("target", &self.target)
            .field("environment", &self.environment)
            .finish()
    }
}

/// Result returned to the frontend after a link has been turned into a saved
/// connection. The one-time password is not included.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessClientImport {
    pub connection: Connection,
    pub app: AccessClientApp,
}

/// Decode and validate an `accessclient://` link.
pub fn parse_link(input: &str) -> Result<AccessClientLink, String> {
    let value = decode_value(input)?;
    let app_name = app_name_from_value(&value)?;
    let (app, host_keys, port_keys, user_keys, password_keys) = match app_name.as_str() {
        "winscp" | "xftp" => (
            AccessClientApp::Sftp,
            &["Host", "host"][..],
            &["Port", "port"][..],
            &["User", "user"][..],
            &["PWD", "pwd"][..],
        ),
        "putty" => (
            AccessClientApp::Terminal,
            &["hn", "Host", "host"][..],
            &["pn", "Port", "port"][..],
            &["un", "User", "user"][..],
            &["pw", "PWD", "pwd"][..],
        ),
        other => {
            return Err(format!(
                "暂不支持 AccessClient 应用「{other}」；目前支持 winscp / xftp 和 putty"
            ));
        }
    };

    let host = string_field(&value, host_keys)
        .ok_or_else(|| "链接缺少堡垒机地址".to_string())?;
    let username = string_field(&value, user_keys)
        .ok_or_else(|| "链接缺少登录用户名".to_string())?;
    let password = string_field(&value, password_keys)
        .ok_or_else(|| "链接缺少一次性口令".to_string())?;
    let port = port_field(&value, port_keys)?;

    validate_component("堡垒机地址", &host)?;
    validate_component("登录用户名", &username)?;
    validate_component("一次性口令", &password)?;

    let target = string_field(&value, &["sn", "st", "wt"]).unwrap_or_default();
    let alias = display_alias(&target, &username, &host);
    let environment = infer_environment(&target);

    Ok(AccessClientLink {
        app,
        host,
        port,
        username,
        password,
        alias,
        target,
        environment,
    })
}

/// Read only the launcher's app name. Used before importing so unsupported
/// apps (for example RDP) can be forwarded to the original AccessClient.
pub fn app_name(input: &str) -> Result<String, String> {
    decode_value(input).and_then(|value| app_name_from_value(&value))
}

/// Whether ShellX has an import path for this launcher app.
pub fn is_supported_link(input: &str) -> Result<bool, String> {
    Ok(matches!(
        app_name(input)?.as_str(),
        "winscp" | "xftp" | "putty"
    ))
}

/// Find an `accessclient://` link in process arguments. The protocol handler
/// launches `shellx.exe --accessclient "<url>"`; accepting a bare URL too makes
/// manual launches and other registrations work.
pub fn link_from_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut expect_link = false;
    for arg in args {
        let arg = arg.as_ref();
        if expect_link {
            return arg.starts_with(PREFIX).then(|| arg.to_string());
        }
        if arg == "--accessclient" {
            expect_link = true;
            continue;
        }
        if let Some(link) = arg.strip_prefix("--accessclient=") {
            return link.starts_with(PREFIX).then(|| link.to_string());
        }
        if arg.starts_with(PREFIX) {
            return Some(arg.to_string());
        }
    }
    None
}

fn app_name_from_value(value: &Value) -> Result<String, String> {
    string_field(value, &["app"])
        .map(|name| name.to_ascii_lowercase())
        .ok_or_else(|| "链接缺少 app 字段".to_string())
}

fn decode_value(input: &str) -> Result<Value, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请粘贴 accessclient:// 链接".into());
    }

    let payload = match trimmed
        .get(..PREFIX.len())
        .filter(|prefix| prefix.eq_ignore_ascii_case(PREFIX))
    {
        Some(_) => &trimmed[PREFIX.len()..],
        // Accept a bare payload as a convenience when the scheme was stripped
        // by a chat client or terminal.
        None => trimmed,
    };
    let payload = percent_decode(payload);
    let payload = payload.replace('-', "+").replace('_', "/");
    let compressed = base64_decode(&payload)
        .map_err(|_| "链接不是有效的 base64 数据".to_string())?;
    if compressed.is_empty() {
        return Err("链接内容为空".into());
    }

    let mut decoder = ZlibDecoder::new(compressed.as_slice());
    let mut raw = Vec::new();
    decoder
        .by_ref()
        .take((MAX_PAYLOAD_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|_| "链接解压失败，可能不是有效的 AccessClient 数据".to_string())?;
    if raw.len() > MAX_PAYLOAD_BYTES {
        return Err("AccessClient 链接数据过大".into());
    }

    serde_json::from_slice(&raw)
        .map_err(|_| "AccessClient 链接内容不是合法 JSON".to_string())
}

fn string_field(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    })
}

fn port_field(value: &Value, keys: &[&str]) -> Result<u16, String> {
    for key in keys {
        let Some(item) = value.get(*key) else {
            continue;
        };
        let port = if let Some(number) = item.as_u64() {
            u16::try_from(number).ok()
        } else {
            item.as_str().and_then(|text| text.trim().parse::<u16>().ok())
        };
        return port
            .filter(|port| *port > 0)
            .ok_or_else(|| "链接中的端口不合法".to_string());
    }
    Ok(22)
}

fn validate_component(label: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err(format!("链接缺少{label}"));
    }
    if value.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return Err(format!("链接中的{label}不合法"));
    }
    Ok(())
}

fn display_alias(target: &str, username: &str, host: &str) -> String {
    let name = target
        .rsplit_once('@')
        .map(|(_, name)| name)
        .unwrap_or(target)
        .trim();
    let alias = if name.is_empty() {
        format!("{username}@{host}")
    } else {
        name.to_string()
    };
    alias.chars().take(80).collect()
}

fn infer_environment(target: &str) -> Environment {
    let text = target.to_lowercase();
    if text.contains("生产") || text.contains("prod") || text.contains("prd") {
        Environment::Prod
    } else if text.contains("预发")
        || text.contains("staging")
        || text.contains("stage")
        || text.contains("uat")
    {
        Environment::Staging
    } else if text.contains("测试")
        || text.contains("test")
        || text.contains("dev")
        || text.contains("sit")
    {
        Environment::Dev
    } else {
        // A bastion target is usually production; the user can lower this in
        // the connection editor if the label is ambiguous.
        Environment::Prod
    }
}

fn percent_decode(input: &str) -> String {
    if !input.contains('%') {
        return input.to_string();
    }
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) = (
                hex_value(bytes[index + 1]),
                hex_value(bytes[index + 2]),
            ) {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encoding::base64_encode;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use serde_json::json;
    use std::io::Write;

    fn make_link(value: Value) -> String {
        let raw = serde_json::to_vec(&value).expect("serialize payload");
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&raw).expect("compress payload");
        let compressed = encoder.finish().expect("finish payload");
        format!("{PREFIX}{}", base64_encode(&compressed))
    }

    #[test]
    fn parses_winscp_link_and_redacts_the_password() {
        let token = base64_encode(b"OTP:test-token ID:740 NAME:root");
        let link = make_link(json!({
            "app": "winscp",
            "Host": "10.50.71.214",
            "Port": "22",
            "User": "shiwx",
            "PWD": token,
            "sn": "衡泰资管nginx"
        }));

        let parsed = parse_link(&link).expect("parse link");
        assert_eq!(parsed.app, AccessClientApp::Sftp);
        assert_eq!(parsed.host, "10.50.71.214");
        assert_eq!(parsed.port, 22);
        assert_eq!(parsed.username, "shiwx");
        assert_eq!(parsed.password, token);
        assert_eq!(parsed.alias, "衡泰资管nginx");
        assert_eq!(parsed.target, "衡泰资管nginx");
        assert_eq!(parsed.environment, Environment::Prod);

        let debug = format!("{parsed:?}");
        assert!(debug.contains("<redacted>"));
        assert!(!debug.contains(&token));
    }

    #[test]
    fn parses_putty_link_with_numeric_fields() {
        let link = make_link(json!({
            "app": "putty",
            "hn": "10.50.71.213",
            "pn": 2222,
            "un": "shiwx",
            "pw": "dGVzdA==",
            "st": "root@资管压力测试机"
        }));

        let parsed = parse_link(&link).expect("parse link");
        assert_eq!(parsed.app, AccessClientApp::Terminal);
        assert_eq!(parsed.host, "10.50.71.213");
        assert_eq!(parsed.port, 2222);
        assert_eq!(parsed.username, "shiwx");
        assert_eq!(parsed.alias, "资管压力测试机");
        assert_eq!(parsed.environment, Environment::Dev);
    }

    #[test]
    fn accepts_a_bare_payload_and_percent_encoding() {
        let link = make_link(json!({
            "app": "winscp",
            "Host": "127.0.0.1",
            "User": "tester",
            "PWD": "YWJj",
            "sn": "demo"
        }));
        let payload = link.strip_prefix(PREFIX).expect("prefix");
        let encoded = payload
            .replace('+', "%2B")
            .replace('/', "%2F")
            .replace('=', "%3D");

        assert_eq!(parse_link(payload).expect("bare payload").alias, "demo");
        assert_eq!(parse_link(&encoded).expect("percent encoded").alias, "demo");
    }

    #[test]
    fn rejects_invalid_or_unsupported_links() {
        assert!(parse_link("").unwrap_err().contains("请粘贴"));
        assert!(parse_link("accessclient://not-base64!").is_err());

        let unsupported = make_link(json!({
            "app": "mstsc",
            "Host": "127.0.0.1",
            "User": "tester",
            "PWD": "YWJj"
        }));
        assert!(parse_link(&unsupported).unwrap_err().contains("暂不支持"));

        let missing_password = make_link(json!({
            "app": "winscp",
            "Host": "127.0.0.1",
            "User": "tester"
        }));
        assert!(parse_link(&missing_password).unwrap_err().contains("一次性口令"));
    }

    #[test]
    fn rejects_a_link_that_is_not_zlib_compressed() {
        let link = format!("{PREFIX}{}", base64_encode(br#"{"app":"winscp"}"#));
        assert!(parse_link(&link).is_err());
    }

    #[test]
    fn peeks_the_app_before_importing() {
        let winscp = make_link(json!({
            "app": "winscp",
            "Host": "127.0.0.1",
            "User": "tester",
            "PWD": "YWJj"
        }));
        let rdp = make_link(json!({
            "app": "mstsc",
            "Host": "127.0.0.1"
        }));

        assert_eq!(app_name(&winscp).unwrap(), "winscp");
        assert!(is_supported_link(&winscp).unwrap());
        assert!(!is_supported_link(&rdp).unwrap());
    }

    #[test]
    fn finds_the_link_in_process_arguments() {
        let link = "accessclient://abc";
        assert_eq!(
            link_from_args(["--accessclient", link]).as_deref(),
            Some(link)
        );
        assert_eq!(link_from_args([link]).as_deref(), Some(link));
        assert_eq!(
            link_from_args(["--accessclient=accessclient://abc"]).as_deref(),
            Some(link)
        );
        assert!(link_from_args(["--mcp-stdio"]).is_none());
        assert!(link_from_args(["--accessclient", "--other"]).is_none());
    }

    #[test]
    fn infers_environment_from_common_target_labels() {
        assert_eq!(infer_environment("生产环境"), Environment::Prod);
        assert_eq!(infer_environment("预发环境"), Environment::Staging);
        assert_eq!(infer_environment("压力测试机"), Environment::Dev);
        assert_eq!(infer_environment("未知目标"), Environment::Prod);
    }
}
