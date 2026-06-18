#[cfg(windows)]
pub mod windows_jump_list;

#[cfg(windows)]
pub use windows_jump_list::refresh_jump_list;

#[cfg(not(windows))]
pub fn refresh_jump_list(_extra: &[(&str, &str)]) -> Result<(), String> {
    Ok(())
}
