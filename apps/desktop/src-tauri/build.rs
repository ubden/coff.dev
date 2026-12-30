fn main() {
    // Without this a change of the channel would keep the old program.
    println!("cargo:rerun-if-env-changed=COFF_CHANNEL");
    println!("cargo:rerun-if-env-changed=COFF_FEED");
    tauri_build::build()
}
