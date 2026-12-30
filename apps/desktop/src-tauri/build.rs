fn main() {
    // Without this a change of the channel would keep the old program.
    println!("cargo:rerun-if-env-changed=COFF_CHANNEL");
    tauri_build::build()
}
