//! Direct COM/WMI access. No command interpreter or PowerShell provider process.
use std::{
    rc::Rc,
    time::{Duration, Instant},
};
use windows::{
    core::{BSTR, PCWSTR},
    Win32::{
        Foundation::RPC_E_CHANGED_MODE,
        System::{Com::*, Ole::*, Variant::*, Wmi::*},
    },
};

fn error(e: windows::core::Error) -> String {
    format!("Windows 系统 API：{e}")
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}
struct Apartment(bool);
impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: Balances the successful `CoInitializeEx` call owned by this `Apartment`.
            unsafe { CoUninitialize() }
        }
    }
}
// Services and each returned Object retain the same apartment. Tail-expression
// temporaries may outlive Wmi, so the apartment must also be retained by Object.
// Rc intentionally prevents moving any COM object to another worker thread.
pub(crate) struct Wmi {
    services: IWbemServices,
    _apartment: Rc<Apartment>,
}
pub(crate) struct Object {
    inner: IWbemClassObject,
    _apartment: Rc<Apartment>,
}
impl Object {
    pub(crate) fn value(&self, name: &str) -> Result<VARIANT, String> {
        let name = wide(name);
        let mut value = VARIANT::default();
        // SAFETY: `name` is NUL-terminated UTF-16 and `value` is a valid out-parameter on the COM apartment thread.
        unsafe {
            self.inner
                .Get(PCWSTR(name.as_ptr()), 0, &mut value, None, None)
        }
        .map_err(error)?;
        Ok(value)
    }
    pub(crate) fn string(&self, name: &str) -> Result<String, String> {
        let value = self.value(name)?;
        if value.vt().0 <= 1 {
            return Ok(String::new());
        }
        BSTR::try_from(&value)
            .map(|v| v.display().to_string())
            .map_err(error)
    }
    pub(crate) fn number(&self, name: &str) -> Result<u32, String> {
        u32::try_from(&self.value(name)?).map_err(error)
    }
    pub(crate) fn boolean(&self, name: &str) -> Result<bool, String> {
        bool::try_from(&self.value(name)?).map_err(error)
    }
    pub(crate) fn strings(&self, name: &str) -> Result<Vec<String>, String> {
        let value = self.value(name)?;
        // SAFETY: Inspects `value`'s discriminant before reading the matching `VARIANT` union arm and validates SAFEARRAY bounds.
        unsafe {
            let raw = &value.Anonymous.Anonymous;
            if raw.vt.0 <= 1 {
                return Ok(Vec::new());
            }
            if raw.vt.0 != (VT_ARRAY.0 | VT_BSTR.0) {
                return Err(format!("{name} 不是字符串数组"));
            }
            let array = raw.Anonymous.parray.cast();
            if SafeArrayGetDim(array) != 1 {
                return Err(format!("{name} 数组维数无效"));
            }
            let start = SafeArrayGetLBound(array, 1).map_err(error)?;
            let end = SafeArrayGetUBound(array, 1).map_err(error)?;
            if end.saturating_sub(start) > 20_000 {
                return Err("系统数组超出读取范围".into());
            }
            let mut values = Vec::new();
            for index in start..=end {
                let mut item = BSTR::new();
                SafeArrayGetElement(array, &index, (&mut item as *mut BSTR).cast())
                    .map_err(error)?;
                values.push(item.display().to_string());
            }
            Ok(values)
        }
    }
}
impl Wmi {
    pub(crate) fn connect(namespace: &str) -> Result<Self, String> {
        // SAFETY: Initializes COM MTA for this thread (paired with `Apartment::drop` if `S_OK`), connects WMI, and sets proxy blanket.
        unsafe {
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            if hr.is_err() && hr != RPC_E_CHANGED_MODE {
                return Err(error(hr.into()));
            }
            let apartment = Rc::new(Apartment(hr.is_ok()));
            let locator: IWbemLocator =
                CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).map_err(error)?;
            let services = locator
                .ConnectServer(
                    &BSTR::from(namespace),
                    &BSTR::new(),
                    &BSTR::new(),
                    &BSTR::new(),
                    WBEM_FLAG_CONNECT_USE_MAX_WAIT.0,
                    &BSTR::new(),
                    None,
                )
                .map_err(error)?;
            CoSetProxyBlanket(
                &services,
                10,
                0,
                PCWSTR::null(),
                RPC_C_AUTHN_LEVEL_CALL,
                RPC_C_IMP_LEVEL_IMPERSONATE,
                None,
                EOAC_NONE,
            )
            .map_err(error)?;
            Ok(Self {
                services,
                _apartment: apartment,
            })
        }
    }
    pub(crate) fn query(&self, query: &str) -> Result<Vec<Object>, String> {
        // SAFETY: Calls WMI `ExecQuery` and iterates returned COM objects on the owning apartment thread with bounded timeouts/counts.
        unsafe {
            let rows = self
                .services
                .ExecQuery(
                    &BSTR::from("WQL"),
                    &BSTR::from(query),
                    WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                    None,
                )
                .map_err(error)?;
            let started = Instant::now();
            let mut result = Vec::new();
            loop {
                let mut object = [None];
                let mut count = 0;
                let status = rows.Next(500, &mut object, &mut count);
                status.ok().map_err(error)?;
                if count == 1 {
                    result.push(Object {
                        inner: object[0].take().ok_or("系统查询返回空对象")?,
                        _apartment: self._apartment.clone(),
                    });
                }
                if status == windows::core::HRESULT(WBEM_S_FALSE.0) {
                    break;
                }
                if started.elapsed() > Duration::from_secs(8) || result.len() > 20_000 {
                    return Err("系统查询超时或超出 20,000 条读取范围".into());
                }
            }
            Ok(result)
        }
    }
    pub(crate) fn invoke(
        &self,
        object: &Object,
        method: &str,
        params: &[(&str, VARIANT)],
    ) -> Result<(), String> {
        // SAFETY: Invokes a WMI method on the owning apartment thread; all wide buffers and `VARIANT` refs stay alive for the calls.
        unsafe {
            let method_wide = wide(method);
            let mut signature = None;
            let mut class = None;
            self.services
                .GetObject(
                    &BSTR::from(object.string("__CLASS")?),
                    WBEM_GENERIC_FLAG_TYPE(0),
                    None,
                    Some(&mut class),
                    None,
                )
                .map_err(error)?;
            class
                .as_ref()
                .ok_or("无法读取系统方法定义")?
                .GetMethod(
                    PCWSTR(method_wide.as_ptr()),
                    0,
                    &mut signature,
                    std::ptr::null_mut(),
                )
                .map_err(error)?;
            let input = match signature {
                Some(s) => Some(s.SpawnInstance(0).map_err(error)?),
                None => None,
            };
            for (name, value) in params {
                let name = wide(name);
                input
                    .as_ref()
                    .ok_or("系统方法没有输入参数")?
                    .Put(PCWSTR(name.as_ptr()), 0, value, 0)
                    .map_err(error)?;
            }
            let mut output = None;
            self.services
                .ExecMethod(
                    &BSTR::from(object.string("__PATH")?),
                    &BSTR::from(method),
                    WBEM_GENERIC_FLAG_TYPE(0),
                    None,
                    input.as_ref(),
                    Some(&mut output),
                    None,
                )
                .map_err(error)?;
            let code = Object {
                inner: output.ok_or("系统方法未返回执行结果")?,
                _apartment: self._apartment.clone(),
            }
            .number("ReturnValue")?;
            if code == 0 {
                Ok(())
            } else {
                Err(format!(
                    "{method} 返回系统状态 {code}{}",
                    if code == 1 {
                        "（需要重新启动，当前变更尚未完成）"
                    } else {
                        ""
                    }
                ))
            }
        }
    }
}
/// Wraps a `SAFEARRAY` in a `VARIANT`; the variant owns the array and clears
/// it on drop, matching the conversion the former `windows_core::VARIANT`
/// helpers performed.
fn array_variant(vt: u16, array: *mut SAFEARRAY) -> VARIANT {
    use std::mem::ManuallyDrop;
    VARIANT {
        Anonymous: VARIANT_0 {
            Anonymous: ManuallyDrop::new(VARIANT_0_0 {
                vt: VARENUM(vt),
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: VARIANT_0_0_0 { parray: array },
            }),
        },
    }
}
pub(crate) fn string_array(values: &[&str]) -> Result<VARIANT, String> {
    // SAFETY: Allocates a 1D `VT_BSTR` SAFEARRAY wrapped in an owning `VARIANT` and fills valid indices within `values.len()`.
    unsafe {
        let array = SafeArrayCreateVector(VT_BSTR, 0, values.len() as u32);
        if array.is_null() {
            return Err("无法分配系统参数数组".into());
        }
        let result = array_variant(VT_ARRAY.0 | VT_BSTR.0, array);
        for (index, value) in values.iter().enumerate() {
            let item = BSTR::from(*value);
            SafeArrayPutElement(array, &(index as i32), item.as_ptr().cast()).map_err(error)?;
        }
        Ok(result)
    }
}
pub(crate) fn uint16_array(values: &[u16]) -> Result<VARIANT, String> {
    // SAFETY: Allocates a 1D `VT_I4` SAFEARRAY wrapped in an owning `VARIANT` and fills valid indices within `values.len()`.
    unsafe {
        let array = SafeArrayCreateVector(VT_I4, 0, values.len() as u32);
        if array.is_null() {
            return Err("无法分配系统参数数组".into());
        }
        let result = array_variant(VT_ARRAY.0 | VT_I4.0, array);
        // WMI represents CIM uint16 as VT_I4, including array elements.
        for (index, value) in values.iter().enumerate() {
            let value = i32::from(*value);
            SafeArrayPutElement(array, &(index as i32), (&value as *const i32).cast())
                .map_err(error)?;
        }
        Ok(result)
    }
}
