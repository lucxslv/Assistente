//! Volume e mudo do sistema pelo Core Audio do Windows (IAudioEndpointVolume).
//!
//! Antes o Desktop simulava 50 toques de "volume -" e N de "volume +", e o mudo só
//! alternava o estado (pedir mudo num PC já mudo desmutava). Agora define o estado,
//! como o motor Python (pycaw), com as mesmas mensagens. Plano E3.

/// Mensagem igual à do Python (tools/system_control.py::set_system_volume).
pub fn describe_change(level: Option<i32>, mute: Option<bool>) -> String {
    let mut parts = Vec::new();
    if let Some(m) = mute {
        parts.push(format!("O áudio do sistema foi {}.", if m { "mutado" } else { "desmutado" }));
    }
    if let Some(l) = level {
        parts.push(format!("O volume do sistema foi ajustado para {}%.", l.clamp(0, 100)));
    }
    if parts.is_empty() {
        "Nenhuma alteração de volume solicitada.".into()
    } else {
        parts.join(" ")
    }
}

#[cfg(windows)]
fn apply(level: Option<i32>, mute: Option<bool>) -> Result<(), String> {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

    let fail = |what: &str, e: windows::core::Error| format!("Ocorreu um erro ao tentar alterar o volume ({}): {}", what, e.message());
    unsafe {
        // Thread própria (spawn_blocking): inicializa o COM nela. Se já estiver
        // inicializado, o retorno é ignorado e o COM continua utilizável.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| fail("enumerar dispositivos", e))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| fail("sem dispositivo de saída de áudio", e))?;
        let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).map_err(|e| fail("ativar volume", e))?;
        if let Some(m) = mute {
            endpoint.SetMute(m, std::ptr::null()).map_err(|e| fail("mudo", e))?;
        }
        if let Some(l) = level {
            endpoint
                .SetMasterVolumeLevelScalar(l.clamp(0, 100) as f32 / 100.0, std::ptr::null())
                .map_err(|e| fail("nível", e))?;
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply(_level: Option<i32>, _mute: Option<bool>) -> Result<(), String> {
    Err("Controle de volume não suportado neste sistema.".into())
}

/// Define o volume (0-100) e/ou o mudo do dispositivo de saída padrão.
#[tauri::command]
pub async fn set_audio_volume(level: Option<i32>, mute: Option<bool>) -> Result<String, String> {
    if level.is_none() && mute.is_none() {
        return Ok(describe_change(None, None));
    }
    tauri::async_runtime::spawn_blocking(move || apply(level, mute).map(|_| describe_change(level, mute)))
        .await
        .map_err(|e| format!("Erro interno ao ajustar o volume: {}", e))?
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn messages_match_python() {
        assert_eq!(describe_change(Some(30), None), "O volume do sistema foi ajustado para 30%.");
        assert_eq!(describe_change(Some(150), None), "O volume do sistema foi ajustado para 100%.");
        assert_eq!(describe_change(None, Some(true)), "O áudio do sistema foi mutado.");
        assert_eq!(
            describe_change(Some(10), Some(false)),
            "O áudio do sistema foi desmutado. O volume do sistema foi ajustado para 10%."
        );
        assert_eq!(describe_change(None, None), "Nenhuma alteração de volume solicitada.");
    }

    #[test]
    fn core_audio_answers_without_panicking() {
        // O runner do CI pode não ter placa de som: aí o erro precisa ser claro, não um pânico.
        match apply(None, None) {
            Ok(()) => {}
            Err(e) => assert!(e.starts_with("Ocorreu um erro ao tentar alterar o volume"), "{}", e),
        }
    }
}
