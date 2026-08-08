use crate::ports::catalog;
use crate::ports::dto::PortListenerDto;

pub fn enrich_listener(listener: &mut PortListenerDto) {
    let info = catalog::enrich(
        listener.port,
        &listener.local_address,
        &listener.process_name,
    );
    listener.category = Some(info.category.as_str().to_string());
    listener.service_name = info.service_name;
    listener.risk_level = Some(info.risk_level.as_str().to_string());
    listener.risk_reason = info.risk_reason;
}
