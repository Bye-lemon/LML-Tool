//! Bounded HTTP response reads and public-destination pinning for untrusted URLs.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use reqwest::{ClientBuilder, Response, Url};

pub(crate) async fn read_limited(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(format!("响应超过 {limit} 字节"));
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err(format!("响应超过 {limit} 字节"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(crate) fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_public_ipv4(ip),
        IpAddr::V6(ip) => is_public_ipv6(ip),
    }
}

pub(crate) fn credential_url_is_transport_safe(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.scheme() == "https" {
        return true;
    }
    if url.scheme() != "http" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    host.eq_ignore_ascii_case("localhost")
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<IpAddr>()
            .is_ok_and(|address| address.is_loopback())
}

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let value = u32::from(ip);
    let in_cidr = |network: u32, prefix: u32| value & (u32::MAX << (32 - prefix)) == network;

    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_multicast()
        || in_cidr(u32::from(Ipv4Addr::new(0, 0, 0, 0)), 8)
        || in_cidr(u32::from(Ipv4Addr::new(100, 64, 0, 0)), 10)
        || in_cidr(u32::from(Ipv4Addr::new(192, 0, 0, 0)), 24)
        || in_cidr(u32::from(Ipv4Addr::new(192, 0, 2, 0)), 24)
        || in_cidr(u32::from(Ipv4Addr::new(198, 18, 0, 0)), 15)
        || in_cidr(u32::from(Ipv4Addr::new(198, 51, 100, 0)), 24)
        || in_cidr(u32::from(Ipv4Addr::new(203, 0, 113, 0)), 24)
        || in_cidr(u32::from(Ipv4Addr::new(240, 0, 0, 0)), 4))
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(mapped) = ip.to_ipv4_mapped() {
        return is_public_ipv4(mapped);
    }
    let octets = ip.octets();
    // IPv6 global unicast is currently allocated from 2000::/3. Exclude
    // documentation and 6to4 ranges, which can embed non-public destinations.
    let global_unicast = octets[0] & 0xe0 == 0x20;
    let documentation = octets[..4] == [0x20, 0x01, 0x0d, 0xb8];
    let six_to_four = octets[0..2] == [0x20, 0x02];
    global_unicast && !documentation && !six_to_four && !ip.is_multicast()
}

pub(crate) async fn resolve_public_addresses(url: &Url) -> Result<Vec<SocketAddr>, String> {
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("目标必须是无凭据的 HTTP(S) 地址".into());
    }
    let host = url.host_str().ok_or("目标地址缺少主机名")?;
    let port = url.port_or_known_default().ok_or("目标地址缺少有效端口")?;
    let addresses = if let Ok(ip) = host.parse::<IpAddr>() {
        vec![SocketAddr::new(ip, port)]
    } else {
        tokio::net::lookup_host((host, port))
            .await
            .map_err(|_| "无法解析目标主机")?
            .collect()
    };
    if addresses.is_empty() || addresses.iter().any(|address| !is_public_ip(address.ip())) {
        return Err("目标解析到非公网地址，已拒绝请求".into());
    }
    Ok(addresses)
}

pub(crate) fn pin_host(
    builder: ClientBuilder,
    url: &Url,
    addresses: &[SocketAddr],
) -> ClientBuilder {
    let Some(host) = url.host_str() else {
        return builder;
    };
    if host.parse::<IpAddr>().is_ok() {
        builder
    } else {
        builder.resolve_to_addrs(host, addresses)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_ip_filter_rejects_private_reserved_and_mapped_private_addresses() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "192.0.2.1",
            "198.18.0.1",
            "224.0.0.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip} must be rejected");
        }
        for ip in ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip} must be allowed");
        }
    }

    #[test]
    fn credential_urls_allow_https_and_loopback_http_only() {
        for url in [
            "https://api.example/v1",
            "http://localhost:1234",
            "http://127.0.0.1:1234",
            "http://[::1]:1234",
        ] {
            assert!(
                credential_url_is_transport_safe(&Url::parse(url).unwrap()),
                "{url}"
            );
        }
        for url in [
            "http://api.example",
            "http://192.168.1.5",
            "https://user:secret@api.example",
        ] {
            assert!(
                !credential_url_is_transport_safe(&Url::parse(url).unwrap()),
                "{url}"
            );
        }
    }
}
