//! Teclado: press_key e type_text pelo SendInput do Windows (plano E3).
//!
//! Mesmos nomes de tecla do motor Python (pyautogui): 'enter', 'ctrl+c', 'win+d',
//! 'alt+tab', 'f5'... type_text manda o texto como Unicode, então acentos e emojis
//! saem certos em qualquer layout de teclado.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    /// Tecla virtual do Windows (VK_*) e se é uma tecla "estendida" (setas, Home, Win...).
    Virtual { vk: u16, extended: bool },
    /// Caractere enviado como Unicode (ex.: ',' ou 'ç').
    Char(char),
}

fn named_key(name: &str) -> Option<Key> {
    let v = |vk: u16| Some(Key::Virtual { vk, extended: false });
    let e = |vk: u16| Some(Key::Virtual { vk, extended: true });
    match name {
        "enter" | "return" => v(0x0D),
        "tab" => v(0x09),
        "space" | "espaço" | "espaco" => v(0x20),
        "backspace" => v(0x08),
        "esc" | "escape" => v(0x1B),
        "delete" | "del" => e(0x2E),
        "insert" | "ins" => e(0x2D),
        "home" => e(0x24),
        "end" => e(0x23),
        "pageup" | "pgup" => e(0x21),
        "pagedown" | "pgdn" => e(0x22),
        "up" => e(0x26),
        "down" => e(0x28),
        "left" => e(0x25),
        "right" => e(0x27),
        "ctrl" | "control" | "ctrlleft" => v(0x11),
        "alt" | "altleft" => v(0x12),
        "shift" | "shiftleft" => v(0x10),
        "win" | "winleft" | "windows" | "super" | "command" => e(0x5B),
        "menu" | "apps" => e(0x5D),
        "capslock" => v(0x14),
        "printscreen" | "prtsc" | "prtscr" => e(0x2C),
        "volumeup" => e(0xAF),
        "volumedown" => e(0xAE),
        "volumemute" => e(0xAD),
        "playpause" => e(0xB3),
        "nexttrack" => e(0xB0),
        "prevtrack" => e(0xB1),
        _ => None,
    }
}

fn parse_one(token: &str) -> Result<Key, String> {
    let name = token.trim().to_lowercase();
    if name.is_empty() {
        return Err("tecla vazia na combinação".into());
    }
    if let Some(key) = named_key(&name) {
        return Ok(key);
    }
    if let Some(n) = name.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
        if (1..=24).contains(&n) {
            return Ok(Key::Virtual { vk: 0x70 + n - 1, extended: false });
        }
    }
    let mut chars = name.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) if c.is_ascii_alphabetic() => Ok(Key::Virtual { vk: c.to_ascii_uppercase() as u16, extended: false }),
        (Some(c), None) if c.is_ascii_digit() => Ok(Key::Virtual { vk: c as u16, extended: false }),
        (Some(c), None) => Ok(Key::Char(c)),
        _ => Err(format!("tecla desconhecida: '{}'", token.trim())),
    }
}

/// "ctrl+shift+esc" -> [Ctrl, Shift, Esc]. "+" sozinho vale como a tecla '+'.
pub fn parse_combo(combo: &str) -> Result<Vec<Key>, String> {
    let trimmed = combo.trim();
    if trimmed == "+" {
        return Ok(vec![Key::Char('+')]);
    }
    trimmed.split('+').map(parse_one).collect()
}

#[cfg(windows)]
mod send {
    use super::Key;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY,
        KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VIRTUAL_KEY,
    };

    fn event(vk: u16, scan: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 },
            },
        }
    }

    fn key_events(key: Key, up: bool) -> Vec<INPUT> {
        let release = if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) };
        match key {
            Key::Virtual { vk, extended } => {
                let flags = if extended { release | KEYEVENTF_EXTENDEDKEY } else { release };
                vec![event(vk, 0, flags)]
            }
            Key::Char(c) => {
                let mut units = [0u16; 2];
                c.encode_utf16(&mut units)
                    .iter()
                    .map(|&unit| event(0, unit, KEYEVENTF_UNICODE | release))
                    .collect()
            }
        }
    }

    fn dispatch(inputs: &[INPUT]) -> Result<(), String> {
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize != inputs.len() {
            return Err(
                "o Windows bloqueou o envio de teclas (janela de administrador ou tela de bloqueio em foco)".into(),
            );
        }
        Ok(())
    }

    /// Segura as teclas na ordem e solta na ordem inversa (ctrl+c = ctrl↓ c↓ c↑ ctrl↑).
    pub fn press(keys: &[Key]) -> Result<(), String> {
        let mut inputs: Vec<INPUT> = keys.iter().flat_map(|&k| key_events(k, false)).collect();
        inputs.extend(keys.iter().rev().flat_map(|&k| key_events(k, true)));
        dispatch(&inputs)
    }

    pub fn type_text(text: &str) -> Result<(), String> {
        let mut inputs = Vec::with_capacity(text.len() * 2);
        for c in text.chars() {
            // Quebra de linha e tab como teclas de verdade: nem todo app aceita "\n" Unicode.
            let key = match c {
                '\n' => Key::Virtual { vk: 0x0D, extended: false },
                '\r' => continue,
                '\t' => Key::Virtual { vk: 0x09, extended: false },
                other => Key::Char(other),
            };
            inputs.extend(key_events(key, false));
            inputs.extend(key_events(key, true));
        }
        // Em blocos, para não estourar a fila de entrada em textos longos.
        for chunk in inputs.chunks(400) {
            dispatch(chunk)?;
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod send {
    use super::Key;
    pub fn press(_keys: &[Key]) -> Result<(), String> {
        Err("teclado só é suportado no Windows".into())
    }
    pub fn type_text(_text: &str) -> Result<(), String> {
        Err("teclado só é suportado no Windows".into())
    }
}

#[tauri::command]
pub fn press_key(key: String) -> Result<String, String> {
    let keys = parse_combo(&key).map_err(|e| format!("Erro ao tentar pressionar '{}': {}", key, e))?;
    send::press(&keys).map_err(|e| format!("Erro ao tentar pressionar '{}': {}", key, e))?;
    Ok(format!("Tecla(s) '{}' pressionada(s) com sucesso.", key))
}

#[tauri::command]
pub fn type_text(text: String) -> Result<String, String> {
    if text.is_empty() {
        return Err("Erro ao tentar digitar o texto: texto vazio.".into());
    }
    send::type_text(&text).map_err(|e| format!("Erro ao tentar digitar o texto: {}", e))?;
    Ok("Texto digitado com sucesso na janela atual.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vk(code: u16) -> Key {
        Key::Virtual { vk: code, extended: false }
    }

    #[test]
    fn parses_the_same_names_as_pyautogui() {
        assert_eq!(parse_combo("enter").unwrap(), vec![vk(0x0D)]);
        assert_eq!(parse_combo("ctrl+c").unwrap(), vec![vk(0x11), vk(0x43)]);
        assert_eq!(parse_combo("Ctrl + Shift + Esc").unwrap(), vec![vk(0x11), vk(0x10), vk(0x1B)]);
        assert_eq!(parse_combo("win+d").unwrap(), vec![Key::Virtual { vk: 0x5B, extended: true }, vk(0x44)]);
        assert_eq!(parse_combo("alt+f4").unwrap(), vec![vk(0x12), vk(0x73)]);
        assert_eq!(parse_combo("f12").unwrap(), vec![vk(0x7B)]);
        assert_eq!(parse_combo("5").unwrap(), vec![vk(0x35)]);
        assert_eq!(parse_combo("up").unwrap(), vec![Key::Virtual { vk: 0x26, extended: true }]);
        assert_eq!(parse_combo("ç").unwrap(), vec![Key::Char('ç')]);
        assert_eq!(parse_combo("+").unwrap(), vec![Key::Char('+')]);
    }

    #[test]
    fn rejects_unknown_keys_with_the_name() {
        let err = parse_combo("ctrl+tecla_magica").unwrap_err();
        assert!(err.contains("tecla_magica"), "{}", err);
        assert!(parse_combo("ctrl+").is_err());
        assert!(press_key("ctrl+tecla_magica".into()).unwrap_err().starts_with("Erro ao tentar pressionar"));
    }

    #[test]
    fn empty_text_is_an_error() {
        assert!(type_text(String::new()).is_err());
    }
}
