fn main() {
    #[cfg(windows)]
    {
        if let Ok(current_path) = std::env::var("PATH") {
            let mingw = r"C:\msys64\mingw64\bin";
            if !current_path.to_lowercase().contains("mingw64") && std::path::Path::new(mingw).exists() {
                std::env::set_var("PATH", format!("{};{}", mingw, current_path));
            }
        }
    }
    // APIs da user32 declaradas à mão (LockWorkStation, keybd_event, RegisterHotKey...).
    // Sem isto o link depende de alguma dependência puxar a user32 por acaso.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rustc-link-lib=user32");
    }
    tauri_build::build()
}

