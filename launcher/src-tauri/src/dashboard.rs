//! Windows performance counters, only sampled while the home page is visible.
#[cfg(windows)]
mod pdh {
    use std::{collections::HashMap, sync::Mutex};
    #[repr(C)]
    struct Value { status: u32, number: f64 }
    #[repr(C)]
    struct Item { name: *const u16, value: Value }
    #[link(name="pdh")]
    unsafe extern "system" {
        fn PdhOpenQueryW(source: *const u16, user: usize, query: *mut usize) -> i32;
        fn PdhAddEnglishCounterW(query: usize, path: *const u16, user: usize, counter: *mut usize) -> i32;
        fn PdhCollectQueryData(query: usize) -> i32;
        fn PdhGetFormattedCounterArrayW(counter: usize, format: u32, size: *mut u32, count: *mut u32, data: *mut Item) -> i32;
    }
    static QUERY: Mutex<(usize,[usize;4])> = Mutex::new((0,[0;4]));

    fn read(counter: usize, index: usize) -> Option<f64> {
        if counter == 0 { return None }
        let (mut size,mut count) = (0,0);
        // PDH writes an aligned array followed by NUL-terminated instance names.
        unsafe {
            PdhGetFormattedCounterArrayW(counter,0x200,&mut size,&mut count,std::ptr::null_mut());
            if size == 0 || size > 4*1024*1024 { return None }
            let mut storage = vec![0u64;(size as usize).div_ceil(8)];
            let ptr = storage.as_mut_ptr().cast::<Item>();
            if PdhGetFormattedCounterArrayW(counter,0x200,&mut size,&mut count,ptr) != 0
                || count as usize > storage.len()*8/std::mem::size_of::<Item>() { return None }
            let mut engines = HashMap::<String,f64>::new();
            for row in std::slice::from_raw_parts(ptr,count as usize) {
                let v = row.value.number;
                if row.value.status > 1 || !v.is_finite() || v < 0.0 { continue }
                if index == 0 {
                    if !row.name.is_null() && windows::core::PCWSTR(row.name).to_string().ok()?.ends_with("_Total") {
                        return Some(v.min(100.0))
                    }
                    continue;
                }
                if index == 3 { *engines.entry(String::new()).or_default() += v; continue }
                if row.name.is_null() { continue }
                let name = windows::core::PCWSTR(row.name).to_string().ok()?;
                if let Some((_,key)) = name.split_once("_luid_") {
                    *engines.entry(key.into()).or_default() += v;
                }
            }
            engines.into_values().reduce(f64::max).map(|v| if index==3 {v/1073741824.0} else {v.min(100.0)})
        }
    }

    fn counters() -> [Option<f64>;4] {
        let Ok(mut guard) = QUERY.lock() else { return [None;4] };
        let (query,counters) = &mut *guard;
        // A single query lives for the process lifetime. Mutex serializes PDH access.
        unsafe {
            if *query == 0 {
                if PdhOpenQueryW(std::ptr::null(),0,query) != 0 { return [None;4] }
                for (counter,path) in counters.iter_mut().zip([
                    r"\Processor(*)\% Processor Time",
                    r"\GPU Engine(*)\Utilization Percentage",
                    "",
                    r"\GPU Adapter Memory(*)\Dedicated Usage",
                ]) {
                    if path.is_empty() { continue }
                    let path:Vec<u16> = path.encode_utf16().chain([0]).collect();
                    if PdhAddEnglishCounterW(*query,path.as_ptr(),0,counter) != 0 { *counter = 0 }
                }
            }
            if PdhCollectQueryData(*query) != 0 { return [None;4] }
        }
        std::array::from_fn(|i| read(counters[i],i))
    }

    pub(super) fn poll() -> [Option<f64>;4] {
        let mut values = counters();
        use windows::Win32::System::SystemInformation::{MEMORYSTATUSEX, GlobalMemoryStatusEx};
        let mut mem = MEMORYSTATUSEX::default();
        mem.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if unsafe { GlobalMemoryStatusEx(&mut mem) }.is_ok() { values[2]=Some(mem.dwMemoryLoad as f64) }
        values
    }
}

#[tauri::command]
pub(crate) async fn dashboard_stats() -> [Option<f64>;4] {
    #[cfg(windows)]
    { tauri::async_runtime::spawn_blocking(pdh::poll).await.unwrap_or([None;4]) }
    #[cfg(not(windows))]
    { [None;4] }
}
