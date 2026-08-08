use crate::ports::dto::{PortListenerDto, PortLookupDto};
use crate::ports::scan::list_listeners;

pub fn lookup_port(port: u16) -> Result<PortLookupDto, String> {
    if port == 0 {
        return Err("端口号无效".to_string());
    }

    let all = list_listeners()?;
    let listeners: Vec<PortListenerDto> = all.into_iter().filter(|l| l.port == port).collect();
    Ok(PortLookupDto {
        port,
        in_use: !listeners.is_empty(),
        listeners,
    })
}
