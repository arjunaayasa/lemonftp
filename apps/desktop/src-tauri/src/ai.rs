use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::error::Error;
use std::time::Duration;

pub const AI_CONFIG_SETTING_KEY: &str = "ai_config_v1";
pub const AI_SECRET_KEY: &str = "lemonftp:ai:api_key";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    #[default]
    OpenaiCompatible,
    Anthropic,
    Gemini,
}

impl AiProvider {
    pub fn default_base_url(self) -> &'static str {
        match self {
            Self::OpenaiCompatible => "https://api.openai.com/v1",
            Self::Anthropic => "https://api.anthropic.com",
            Self::Gemini => "https://generativelanguage.googleapis.com",
        }
    }

    pub fn default_model(self) -> &'static str {
        match self {
            Self::OpenaiCompatible => "gpt-4.1-mini",
            Self::Anthropic => "claude-3-7-sonnet-latest",
            Self::Gemini => "gemini-2.5-flash",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::OpenaiCompatible => "OpenAI-Compatible",
            Self::Anthropic => "Anthropic",
            Self::Gemini => "Gemini",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredAiConfig {
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub temperature: f32,
    pub auto_approve_mutations: bool,
}

impl Default for StoredAiConfig {
    fn default() -> Self {
        let provider = AiProvider::OpenaiCompatible;
        Self {
            provider,
            base_url: provider.default_base_url().to_string(),
            model: provider.default_model().to_string(),
            temperature: 0.2,
            auto_approve_mutations: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiConfigView {
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub temperature: f32,
    pub auto_approve_mutations: bool,
    pub has_api_key: bool,
}

impl AiConfigView {
    pub fn from_stored(stored: StoredAiConfig, has_api_key: bool) -> Self {
        Self {
            provider: stored.provider,
            base_url: stored.base_url,
            model: stored.model,
            temperature: stored.temperature,
            auto_approve_mutations: stored.auto_approve_mutations,
            has_api_key,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveAiConfigInput {
    pub provider: AiProvider,
    pub base_url: String,
    pub model: String,
    pub temperature: Option<f32>,
    pub auto_approve_mutations: bool,
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AiToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiChatMessage {
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<AiToolCall>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiToolDefinition {
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiChatTurnResponse {
    pub content: String,
    pub tool_calls: Vec<AiToolCall>,
    pub finish_reason: Option<String>,
    pub model: Option<String>,
}

fn format_reqwest_error(err: &reqwest::Error) -> String {
    let mut msg = err.to_string();
    let mut source = err.source();
    while let Some(cause) = source {
        msg.push_str(": ");
        msg.push_str(&cause.to_string());
        source = cause.source();
    }
    msg
}

fn extract_provider_error(status: reqwest::StatusCode, body_text: &str) -> String {
    if let Ok(parsed) = serde_json::from_str::<Value>(body_text) {
        if let Some(msg) = parsed
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
        {
            return format!("AI API error ({status}): {msg}");
        }
        if let Some(msg) = parsed.get("error").and_then(Value::as_str) {
            return format!("AI API error ({status}): {msg}");
        }
        if let Some(msg) = parsed.get("message").and_then(Value::as_str) {
            return format!("AI API error ({status}): {msg}");
        }
    }
    let snippet = body_text.trim();
    if snippet.is_empty() {
        format!("AI API returned HTTP {status}")
    } else {
        let short: String = snippet.chars().take(280).collect();
        format!("AI API error ({status}): {short}")
    }
}

pub fn build_openai_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        AiProvider::OpenaiCompatible.default_base_url()
    } else {
        trimmed
    };
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    }
}

pub fn build_anthropic_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        AiProvider::Anthropic.default_base_url()
    } else {
        trimmed
    };
    if base.ends_with("/messages") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

pub fn build_gemini_url(base_url: &str, model: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        AiProvider::Gemini.default_base_url()
    } else {
        trimmed
    };
    let clean_model = model.trim().trim_start_matches("models/");
    if base.contains(":generateContent") {
        base.to_string()
    } else if base.ends_with("/v1beta") || base.ends_with("/v1") {
        format!("{base}/models/{clean_model}:generateContent")
    } else {
        format!("{base}/v1beta/models/{clean_model}:generateContent")
    }
}

pub fn build_openai_payload(
    config: &StoredAiConfig,
    messages: &[AiChatMessage],
    tools: &[AiToolDefinition],
) -> Value {
    let serialized_messages: Vec<Value> = messages
        .iter()
        .map(|msg| match msg.role.as_str() {
            "tool" => json!({
                "role": "tool",
                "tool_call_id": msg.tool_call_id.clone().unwrap_or_else(|| "call_unknown".to_string()),
                "content": msg.content,
            }),
            "assistant" if !msg.tool_calls.is_empty() => {
                let calls: Vec<Value> = msg
                    .tool_calls
                    .iter()
                    .map(|tc| {
                        let args_str = serde_json::to_string(&tc.arguments)
                            .unwrap_or_else(|_| "{}".to_string());
                        json!({
                            "id": tc.id,
                            "type": "function",
                            "function": {
                                "name": tc.name,
                                "arguments": args_str,
                            }
                        })
                    })
                    .collect();
                let content_val = if msg.content.is_empty() {
                    Value::Null
                } else {
                    Value::String(msg.content.clone())
                };
                json!({
                    "role": "assistant",
                    "content": content_val,
                    "tool_calls": calls,
                })
            }
            _ => json!({
                "role": msg.role,
                "content": msg.content,
            }),
        })
        .collect();

    let mut payload = json!({
        "model": config.model,
        "messages": serialized_messages,
        "temperature": config.temperature,
    });

    if !tools.is_empty() {
        let serialized_tools: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    }
                })
            })
            .collect();
        payload["tools"] = Value::Array(serialized_tools);
        payload["tool_choice"] = Value::String("auto".to_string());
    }

    payload
}

pub fn parse_openai_response(body: &Value) -> Result<AiChatTurnResponse, String> {
    let choice = body
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .ok_or_else(|| "AI response missing choices[0]".to_string())?;

    let message = choice
        .get("message")
        .ok_or_else(|| "AI response missing choices[0].message".to_string())?;

    let content = match message.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };

    let mut tool_calls = Vec::new();
    if let Some(raw_calls) = message.get("tool_calls").and_then(Value::as_array) {
        for (idx, call) in raw_calls.iter().enumerate() {
            let id = call
                .get("id")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("call_{idx}"));
            let func = call.get("function");
            let Some(name) = func
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .map(ToString::to_string)
            else {
                continue;
            };
            let arguments = match func.and_then(|f| f.get("arguments")) {
                Some(Value::String(raw)) => {
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        json!({})
                    } else {
                        serde_json::from_str::<Value>(trimmed).unwrap_or_else(|_| json!({}))
                    }
                }
                Some(Value::Object(map)) => Value::Object(map.clone()),
                _ => json!({}),
            };
            tool_calls.push(AiToolCall {
                id,
                name,
                arguments,
            });
        }
    }

    let finish_reason = choice
        .get("finish_reason")
        .and_then(Value::as_str)
        .map(ToString::to_string);
    let model = body
        .get("model")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    Ok(AiChatTurnResponse {
        content,
        tool_calls,
        finish_reason,
        model,
    })
}

pub fn build_anthropic_payload(
    config: &StoredAiConfig,
    messages: &[AiChatMessage],
    tools: &[AiToolDefinition],
) -> Value {
    let mut system_parts = Vec::new();
    let mut out_messages: Vec<Value> = Vec::new();

    for msg in messages {
        match msg.role.as_str() {
            "system" => {
                if !msg.content.trim().is_empty() {
                    system_parts.push(msg.content.clone());
                }
            }
            "tool" => {
                let block = json!({
                    "type": "tool_result",
                    "tool_use_id": msg.tool_call_id.clone().unwrap_or_else(|| "toolu_unknown".to_string()),
                    "content": msg.content,
                });
                let merged = if let Some(last) = out_messages.last_mut() {
                    if last.get("role").and_then(Value::as_str) == Some("user") {
                        if let Some(arr) = last.get_mut("content").and_then(Value::as_array_mut) {
                            arr.push(block.clone());
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                };
                if !merged {
                    out_messages.push(json!({
                        "role": "user",
                        "content": [block],
                    }));
                }
            }
            "assistant" => {
                let mut blocks = Vec::new();
                if !msg.content.trim().is_empty() {
                    blocks.push(json!({ "type": "text", "text": msg.content }));
                }
                for tc in &msg.tool_calls {
                    blocks.push(json!({
                        "type": "tool_use",
                        "id": tc.id,
                        "name": tc.name,
                        "input": if tc.arguments.is_object() { tc.arguments.clone() } else { json!({}) },
                    }));
                }
                if blocks.is_empty() {
                    blocks.push(json!({ "type": "text", "text": "" }));
                }
                out_messages.push(json!({
                    "role": "assistant",
                    "content": blocks,
                }));
            }
            _ => {
                out_messages.push(json!({
                    "role": "user",
                    "content": [{ "type": "text", "text": msg.content }],
                }));
            }
        }
    }

    let mut payload = json!({
        "model": config.model,
        "max_tokens": 4096,
        "temperature": config.temperature,
        "messages": out_messages,
    });

    if !system_parts.is_empty() {
        payload["system"] = Value::String(system_parts.join("\n\n"));
    }

    if !tools.is_empty() {
        let serialized_tools: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "name": t.name,
                    "description": t.description,
                    "input_schema": t.parameters,
                })
            })
            .collect();
        payload["tools"] = Value::Array(serialized_tools);
    }

    payload
}

pub fn parse_anthropic_response(body: &Value) -> Result<AiChatTurnResponse, String> {
    let blocks = body
        .get("content")
        .and_then(Value::as_array)
        .ok_or_else(|| "Anthropic response missing content array".to_string())?;

    let mut texts = Vec::new();
    let mut tool_calls = Vec::new();

    for (idx, block) in blocks.iter().enumerate() {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(t) = block.get("text").and_then(Value::as_str) {
                    texts.push(t.to_string());
                }
            }
            Some("tool_use") => {
                if let Some(name) = block.get("name").and_then(Value::as_str) {
                    let id = block
                        .get("id")
                        .and_then(Value::as_str)
                        .map(ToString::to_string)
                        .unwrap_or_else(|| format!("toolu_{idx}"));
                    let arguments = block.get("input").cloned().unwrap_or_else(|| json!({}));
                    tool_calls.push(AiToolCall {
                        id,
                        name: name.to_string(),
                        arguments,
                    });
                }
            }
            _ => {}
        }
    }

    Ok(AiChatTurnResponse {
        content: texts.join("\n"),
        tool_calls,
        finish_reason: body
            .get("stop_reason")
            .and_then(Value::as_str)
            .map(ToString::to_string),
        model: body
            .get("model")
            .and_then(Value::as_str)
            .map(ToString::to_string),
    })
}

pub fn build_gemini_payload(
    config: &StoredAiConfig,
    messages: &[AiChatMessage],
    tools: &[AiToolDefinition],
) -> Value {
    let mut system_parts = Vec::new();
    let mut contents: Vec<Value> = Vec::new();

    for msg in messages {
        match msg.role.as_str() {
            "system" => {
                if !msg.content.trim().is_empty() {
                    system_parts.push(msg.content.clone());
                }
            }
            "tool" => {
                let response_obj = serde_json::from_str::<Value>(&msg.content)
                    .unwrap_or_else(|_| json!({ "output": msg.content }));
                let normalized_response = if response_obj.is_object() {
                    response_obj
                } else {
                    json!({ "result": response_obj })
                };
                let part = json!({
                    "functionResponse": {
                        "name": msg.tool_name.clone().unwrap_or_else(|| "tool".to_string()),
                        "response": normalized_response,
                    }
                });
                let merged = if let Some(last) = contents.last_mut() {
                    if last.get("role").and_then(Value::as_str) == Some("user") {
                        if let Some(parts) = last.get_mut("parts").and_then(Value::as_array_mut) {
                            parts.push(part.clone());
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                };
                if !merged {
                    contents.push(json!({
                        "role": "user",
                        "parts": [part],
                    }));
                }
            }
            "assistant" => {
                let mut parts = Vec::new();
                if !msg.content.trim().is_empty() {
                    parts.push(json!({ "text": msg.content }));
                }
                for tc in &msg.tool_calls {
                    parts.push(json!({
                        "functionCall": {
                            "name": tc.name,
                            "args": if tc.arguments.is_object() { tc.arguments.clone() } else { json!({}) },
                        }
                    }));
                }
                if !parts.is_empty() {
                    contents.push(json!({
                        "role": "model",
                        "parts": parts,
                    }));
                }
            }
            _ => {
                contents.push(json!({
                    "role": "user",
                    "parts": [{ "text": msg.content }],
                }));
            }
        }
    }

    let mut payload = json!({
        "contents": contents,
        "generationConfig": {
            "temperature": config.temperature,
        },
    });

    if !system_parts.is_empty() {
        payload["systemInstruction"] = json!({
            "parts": [{ "text": system_parts.join("\n\n") }]
        });
    }

    if !tools.is_empty() {
        let decls: Vec<Value> = tools
            .iter()
            .map(|t| {
                json!({
                    "name": t.name,
                    "description": t.description,
                    "parameters": t.parameters,
                })
            })
            .collect();
        payload["tools"] = json!([{ "functionDeclarations": decls }]);
    }

    payload
}

pub fn parse_gemini_response(body: &Value) -> Result<AiChatTurnResponse, String> {
    let candidate = body
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .ok_or_else(|| "Gemini response missing candidates[0]".to_string())?;

    let parts = candidate
        .get("content")
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut texts = Vec::new();
    let mut tool_calls = Vec::new();

    for (idx, part) in parts.iter().enumerate() {
        if let Some(t) = part.get("text").and_then(Value::as_str) {
            texts.push(t.to_string());
        }
        if let Some(fc) = part.get("functionCall") {
            if let Some(name) = fc.get("name").and_then(Value::as_str) {
                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                tool_calls.push(AiToolCall {
                    id: format!("gemini_call_{idx}_{name}"),
                    name: name.to_string(),
                    arguments: args,
                });
            }
        }
    }

    Ok(AiChatTurnResponse {
        content: texts.join("\n"),
        tool_calls,
        finish_reason: candidate
            .get("finishReason")
            .and_then(Value::as_str)
            .map(ToString::to_string),
        model: body
            .get("modelVersion")
            .and_then(Value::as_str)
            .map(ToString::to_string),
    })
}

pub async fn run_ai_chat_turn(
    config: &StoredAiConfig,
    api_key: Option<&str>,
    messages: &[AiChatMessage],
    tools: &[AiToolDefinition],
) -> Result<AiChatTurnResponse, String> {
    if config.model.trim().is_empty() {
        return Err("AI model name cannot be empty. Configure a model in AI Settings.".to_string());
    }

    let trimmed_key = api_key.map(str::trim).filter(|k| !k.is_empty());
    let is_local_endpoint = config.base_url.contains("127.0.0.1")
        || config.base_url.contains("localhost")
        || config.base_url.contains(":11434");

    if trimmed_key.is_none()
        && (!is_local_endpoint || config.provider != AiProvider::OpenaiCompatible)
    {
        return Err(format!(
            "No BYOK API key configured for {}. Open AI Settings and enter your API key.",
            config.provider.label()
        ));
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|err| format!("failed to build HTTP client: {err}"))?;

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    let (url, payload) = match config.provider {
        AiProvider::OpenaiCompatible => {
            if let Some(key) = trimmed_key {
                let auth_val = HeaderValue::from_str(&format!("Bearer {key}"))
                    .map_err(|err| format!("invalid API key header value: {err}"))?;
                headers.insert(AUTHORIZATION, auth_val);
            }
            (
                build_openai_url(&config.base_url),
                build_openai_payload(config, messages, tools),
            )
        }
        AiProvider::Anthropic => {
            if let Some(key) = trimmed_key {
                let key_val = HeaderValue::from_str(key)
                    .map_err(|err| format!("invalid Anthropic API key header: {err}"))?;
                headers.insert("x-api-key", key_val);
            }
            headers.insert("anthropic-version", HeaderValue::from_static("2023-06-01"));
            (
                build_anthropic_url(&config.base_url),
                build_anthropic_payload(config, messages, tools),
            )
        }
        AiProvider::Gemini => {
            if let Some(key) = trimmed_key {
                let key_val = HeaderValue::from_str(key)
                    .map_err(|err| format!("invalid Gemini API key header: {err}"))?;
                headers.insert("x-goog-api-key", key_val);
            }
            (
                build_gemini_url(&config.base_url, &config.model),
                build_gemini_payload(config, messages, tools),
            )
        }
    };

    let body_bytes = serde_json::to_vec(&payload)
        .map_err(|err| format!("failed to serialize AI payload: {err}"))?;

    let resp = client
        .post(&url)
        .headers(headers)
        .body(body_bytes)
        .send()
        .await
        .map_err(|err| format!("AI request failed: {}", format_reqwest_error(&err)))?;

    let status = resp.status();
    let resp_bytes = resp.bytes().await.map_err(|err| {
        format!(
            "failed to read AI response body: {}",
            format_reqwest_error(&err)
        )
    })?;
    let resp_text = String::from_utf8_lossy(&resp_bytes);

    if !status.is_success() {
        return Err(extract_provider_error(status, &resp_text));
    }

    let parsed: Value = serde_json::from_slice(&resp_bytes)
        .map_err(|err| format!("failed to parse AI JSON response: {err}"))?;

    match config.provider {
        AiProvider::OpenaiCompatible => parse_openai_response(&parsed),
        AiProvider::Anthropic => parse_anthropic_response(&parsed),
        AiProvider::Gemini => parse_gemini_response(&parsed),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn builds_provider_urls_cleanly_with_or_without_version_suffix() {
        assert_eq!(
            build_openai_url("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            build_openai_url("https://ai.example.com/v1/chat/completions"),
            "https://ai.example.com/v1/chat/completions"
        );
        assert_eq!(
            build_anthropic_url("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            build_anthropic_url("https://api.anthropic.com/v1"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            build_gemini_url("https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        );
    }

    #[test]
    fn parses_tool_calls_across_openai_anthropic_and_gemini() {
        let openai_body = json!({
            "model": "gpt-4.1-mini",
            "choices": [{
                "finish_reason": "tool_calls",
                "message": {
                    "role": "assistant",
                    "content": "Checking directory first.",
                    "tool_calls": [{
                        "id": "call_1",
                        "type": "function",
                        "function": {
                            "name": "list_remote_dir",
                            "arguments": "{\"path\":\"/var/www\"}"
                        }
                    }]
                }
            }]
        });
        let openai = parse_openai_response(&openai_body).expect("parse openai");
        assert_eq!(openai.tool_calls.len(), 1);
        assert_eq!(openai.tool_calls[0].name, "list_remote_dir");
        assert_eq!(openai.tool_calls[0].arguments["path"], "/var/www");

        let anthropic_body = json!({
            "model": "claude-3-7-sonnet-latest",
            "stop_reason": "tool_use",
            "content": [
                { "type": "text", "text": "Moving file now." },
                {
                    "type": "tool_use",
                    "id": "toolu_01",
                    "name": "move_remote",
                    "input": { "from_path": "/a.txt", "to_path": "/archive/a.txt" }
                }
            ]
        });
        let anthropic = parse_anthropic_response(&anthropic_body).expect("parse anthropic");
        assert_eq!(anthropic.content, "Moving file now.");
        assert_eq!(anthropic.tool_calls.len(), 1);
        assert_eq!(anthropic.tool_calls[0].name, "move_remote");
        assert_eq!(
            anthropic.tool_calls[0].arguments["to_path"],
            "/archive/a.txt"
        );

        let gemini_body = json!({
            "modelVersion": "gemini-2.5-flash",
            "candidates": [{
                "finishReason": "STOP",
                "content": {
                    "parts": [{
                        "functionCall": {
                            "name": "write_remote_file",
                            "args": { "path": "/etc/app.env", "content": "PORT=8080\n" }
                        }
                    }]
                }
            }]
        });
        let gemini = parse_gemini_response(&gemini_body).expect("parse gemini");
        assert_eq!(gemini.tool_calls.len(), 1);
        assert_eq!(gemini.tool_calls[0].name, "write_remote_file");
        assert_eq!(gemini.tool_calls[0].arguments["path"], "/etc/app.env");
    }

    #[tokio::test]
    async fn integration_sends_openai_tool_call_request_to_local_mock_server() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("addr").port();

        let server = tokio::spawn(async move {
            let Ok((mut sock, _)) = listener.accept().await else {
                return;
            };
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            assert!(req.contains("POST /v1/chat/completions"));
            assert!(req.contains("authorization: Bearer sk-test-byok"));
            let body = r#"{"model":"mock-llm","choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":"","tool_calls":[{"id":"call_42","type":"function","function":{"name":"move_remote","arguments":"{\"from_path\":\"/a.txt\",\"to_path\":\"/b/a.txt\"}"}}]}}]}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let cfg = StoredAiConfig {
            provider: AiProvider::OpenaiCompatible,
            base_url: format!("http://127.0.0.1:{port}/v1"),
            model: "mock-llm".to_string(),
            temperature: 0.1,
            auto_approve_mutations: false,
        };
        let msgs = vec![AiChatMessage {
            role: "user".to_string(),
            content: "Move /a.txt to /b/a.txt".to_string(),
            tool_calls: vec![],
            tool_call_id: None,
            tool_name: None,
        }];
        let tools = vec![AiToolDefinition {
            name: "move_remote".to_string(),
            description: "Move remote file".to_string(),
            parameters: json!({ "type": "object" }),
        }];

        let out = run_ai_chat_turn(&cfg, Some("sk-test-byok"), &msgs, &tools)
            .await
            .expect("ai chat turn");
        assert_eq!(out.tool_calls.len(), 1);
        assert_eq!(out.tool_calls[0].name, "move_remote");
        assert_eq!(out.tool_calls[0].arguments["to_path"], "/b/a.txt");
        let _ = server.await;
    }
}
