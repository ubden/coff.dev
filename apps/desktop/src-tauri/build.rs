fn main() {
    // Without this a change of the channel would keep the old program.
    println!("cargo:rerun-if-env-changed=COFF_CHANNEL");
    println!("cargo:rerun-if-env-changed=COFF_FEED");
    // The version stands there, and Windows shows it for coff.exe.
    println!("cargo:rerun-if-changed=../package.json");
    tauri_build::build()
}
