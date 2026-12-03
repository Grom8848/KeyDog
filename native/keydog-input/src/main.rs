//! KeyDog 全局键鼠输入：Windows 低级钩子 -> stdout NDJSON。
//! 纯 std 实现，无第三方 crate；每一行写完立即 flush。

#![allow(non_snake_case)]

use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::io::{self, Write};
use std::mem;
use std::os::raw::c_int;
use std::ptr;
use std::time::{SystemTime, UNIX_EPOCH};

type HHOOK = *mut c_void;
type HINSTANCE = *mut c_void;
type HWND = *mut c_void;
type WPARAM = usize;
type LPARAM = isize;
type LRESULT = isize;
type BOOL = i32;
type DWORD = u32;
type UINT = u32;
type HOOKPROC = Option<unsafe extern "system" fn(c_int, WPARAM, LPARAM) -> LRESULT>;

#[repr(C)]
#[derive(Clone, Copy)]
struct POINT {
    x: i32,
    y: i32,
}

#[repr(C)]
struct MSG {
    hwnd: HWND,
    message: UINT,
    wParam: WPARAM,
    lParam: LPARAM,
    time: DWORD,
    pt: POINT,
    lPrivate: DWORD,
}

#[repr(C)]
struct KBDLLHOOKSTRUCT {
    vkCode: DWORD,
    scanCode: DWORD,
    flags: DWORD,
    time: DWORD,
    dwExtraInfo: usize,
}

#[repr(C)]
struct MSLLHOOKSTRUCT {
    pt: POINT,
    mouseData: DWORD,
    flags: DWORD,
    time: DWORD,
    dwExtraInfo: usize,
}

#[repr(C)]
struct LASTINPUTINFO {
    cbSize: UINT,
    dwTime: DWORD,
}

#[link(name = "user32")]
extern "system" {
    fn SetWindowsHookExW(idHook: c_int, lpfn: HOOKPROC, hMod: HINSTANCE, dwThreadId: DWORD) -> HHOOK;
    fn UnhookWindowsHookEx(hhk: HHOOK) -> BOOL;
    fn CallNextHookEx(hhk: HHOOK, nCode: c_int, wParam: WPARAM, lParam: LPARAM) -> LRESULT;
    fn GetMessageW(lpMsg: *mut MSG, hWnd: HWND, wMsgFilterMin: UINT, wMsgFilterMax: UINT) -> BOOL;
    fn GetKeyState(nVirtKey: c_int) -> i16;
    fn GetLastInputInfo(plii: *mut LASTINPUTINFO) -> BOOL;
    fn SetTimer(hWnd: HWND, nIDEvent: usize, uElapse: UINT, lpTimerFunc: *const c_void) -> usize;
    fn KillTimer(hWnd: HWND, uIDEvent: usize) -> BOOL;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lpModuleName: *const u16) -> HINSTANCE;
    fn GetTickCount64() -> u64;
}

const WH_KEYBOARD_LL: c_int = 13;
const WH_MOUSE_LL: c_int = 14;
const HC_ACTION: c_int = 0;
const WM_KEYDOWN: WPARAM = 0x0100;
const WM_KEYUP: WPARAM = 0x0101;
const WM_SYSKEYDOWN: WPARAM = 0x0104;
const WM_SYSKEYUP: WPARAM = 0x0105;
const WM_MOUSEMOVE: WPARAM = 0x0200;
const LLKHF_EXTENDED: DWORD = 0x01;

// uiohook-napi 的 UiohookKey 用的是 set-1 扫描码（高位扩展键 0xE000/0x0E00）。
// 这里把 Windows 虚拟键映射成同样的 keycode 与 KEY_MAP 同语义的 label。
const LETTER_UC: [u32; 26] = [
    30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38, 50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17,
    45, 21, 44,
];
const LETTER_LABEL: [&str; 26] = [
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R",
    "S", "T", "U", "V", "W", "X", "Y", "Z",
];
const DIGIT_UC: [u32; 10] = [11, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const DIGIT_LABEL: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const F_LABEL: [&str; 24] = [
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "F13", "F14",
    "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
];
const NUMPAD_UC: [u32; 10] = [82, 79, 80, 81, 75, 76, 77, 71, 72, 73];
const NUMPAD_LABEL: [&str; 10] = [
    "Num0", "Num1", "Num2", "Num3", "Num4", "Num5", "Num6", "Num7", "Num8", "Num9",
];

fn map_key(vk: DWORD, scan: DWORD, extended: bool) -> (u32, &'static str) {
    if (0x41..=0x5A).contains(&vk) {
        let i = (vk - 0x41) as usize;
        return (LETTER_UC[i], LETTER_LABEL[i]);
    }
    if (0x30..=0x39).contains(&vk) {
        let i = (vk - 0x30) as usize;
        return (DIGIT_UC[i], DIGIT_LABEL[i]);
    }
    if (0x70..=0x87).contains(&vk) {
        let i = (vk - 0x70) as usize;
        let code = match i {
            0..=9 => 59 + i as u32,
            10 => 87,
            11 => 88,
            _ => 91 + (i as u32 - 12),
        };
        return (code, F_LABEL[i]);
    }
    if (0x60..=0x69).contains(&vk) {
        let i = (vk - 0x60) as usize;
        return (NUMPAD_UC[i], NUMPAD_LABEL[i]);
    }
    match vk {
        0x08 => (14, "Backspace"),
        0x09 => (15, "Tab"),
        0x0D => (28, "Enter"), // VK_RETURN（含小键盘 Enter，语义同为 Enter）
        0x10 => {
            if scan == 0x36 { (54, "Shift") } else { (42, "Shift") }
        }
        0x11 => {
            if extended { (3613, "Ctrl") } else { (29, "Ctrl") }
        }
        0x12 => {
            if extended { (3640, "Alt") } else { (56, "Alt") }
        }
        0x1B => (1, "Esc"),
        0x20 => (57, "Space"),
        0x21 => (3657, "PgUp"),
        0x22 => (3665, "PgDn"),
        0x23 => (3663, "End"),
        0x24 => (3655, "Home"),
        0x25 => (57419, "Left"),
        0x26 => (57416, "Up"),
        0x27 => (57421, "Right"),
        0x28 => (57424, "Down"),
        0x2D => (3666, "Ins"),
        0x2E => (3667, "Del"),
        0x14 => (58, "Caps"),          // VK_CAPITAL（0x2A 不是 Caps）
        0x5B => (3675, "Win"),
        0x5C => (3676, "Win"),
        0x6A => (55, "*"),          // NumpadMultiply
        0x6B => (78, "+"),          // NumpadAdd
        0x6C => (74, "-"),          // NumpadSubtract
        0x6E => (83, "."),          // NumpadDecimal
        0x6F => (3637, "/"),        // NumpadDivide
        0x90 => (69, "NumLock"),
        0x91 => (70, "ScrollLock"),
        0xBA => (39, ";"),          // VK_OEM_1
        0xBB => (13, "="),          // VK_OEM_PLUS
        0xBC => (51, ","),          // VK_OEM_COMMA
        0xBD => (12, "-"),          // VK_OEM_MINUS
        0xBE => (52, "."),          // VK_OEM_PERIOD
        0xBF => (53, "/"),          // VK_OEM_2
        0xC0 => (41, "`"),          // VK_OEM_3
        0xDB => (26, "["),          // VK_OEM_4
        0xDC => (43, "\\"),         // VK_OEM_5
        0xDD => (27, "]"),          // VK_OEM_6
        0xDE => (40, "'"),          // VK_OEM_7
        _ => (vk, "Key"),
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn emit_line(line: &str) {
    let stdout = io::stdout();
    let mut lock = stdout.lock();
    let _ = lock.write_all(line.as_bytes());
    let _ = lock.write_all(b"\n");
    // 关键：逐行立即 flush，Electron 子进程才能低延迟读到事件
    let _ = lock.flush();
}

fn emit_keydown(keycode: u32, label: &str, ctrl: bool, meta: bool, shift: bool, alt: bool, time: u128) {
    emit_line(&format!(
        "{{\"type\":\"keydown\",\"keycode\":{},\"label\":\"{}\",\"ctrl\":{},\"meta\":{},\"shift\":{},\"alt\":{},\"time\":{}}}",
        keycode,
        json_escape(label),
        ctrl,
        meta,
        shift,
        alt,
        time
    ));
}

fn emit_keyup(keycode: u32, label: &str, time: u128) {
    emit_line(&format!(
        "{{\"type\":\"keyup\",\"keycode\":{},\"label\":\"{}\",\"time\":{}}}",
        keycode,
        json_escape(label),
        time
    ));
}

fn emit_mousemove(x: i32, y: i32, time: u128) {
    emit_line(&format!(
        "{{\"type\":\"mousemove\",\"x\":{},\"y\":{},\"time\":{}}}",
        x, y, time
    ));
}

// --selftest 也必须走上面同一套真实序列化函数
fn selftest() {
    let base = 1_700_000_000_000u128;
    emit_keydown(30, "A", false, false, false, false, base);
    emit_keyup(30, "A", base + 1);
    emit_keydown(57, "Space", false, false, false, false, base + 2);
    emit_keyup(57, "Space", base + 3);
    emit_keydown(57419, "Left", true, false, true, false, base + 4);
    emit_keyup(57419, "Left", base + 5);
    emit_mousemove(123, 456, base + 6);
    emit_mousemove(321, 654, base + 7);
}

thread_local! {
    static PRESSED: RefCell<[bool; 256]> = RefCell::new([false; 256]);
    // 每个键上一次「按下沿」的时间：用来识别「keyup 丢了」的情况。
    // 钩子偶发丢事件（比如回调超时被系统摘掉再挂回）时，按下表会永远停在 true，
    // 那个键从此再也发不出 keydown —— 桌宠看起来像「某些键不响应」。
    static LAST_DOWN: RefCell<[u128; 256]> = RefCell::new([0; 256]);
    static LAST_MOUSE: Cell<(i32, i32)> = Cell::new((i32::MIN, i32::MIN));
    // 鼠标移动节流：系统回调可达 1000Hz，而桌宠只需要 60Hz；
    // 不节流的话每一帧像素都要序列化一次 JSON 并走管道，主进程白解析。
    static LAST_MOUSE_MS: Cell<u128> = Cell::new(0);
    // v2.2.0 钩子存活探测：最后一次「真的收到钩子回调」的开机毫秒数。
    // Windows 会在回调超时后把低级钩子静默摘掉，进程活着、stdout 也正常，
    // 但从此一个键都收不到 —— 主进程完全看不出来，只能自己发现。
    static LAST_HOOK_TICK: Cell<u64> = Cell::new(0);
}

// 钩子句柄放在全局：watchdog 要在原线程上重装钩子（低级钩子的回调只会送到安装它的线程）
static mut HK: HHOOK = ptr::null_mut();
static mut MH: HHOOK = ptr::null_mut();
// 连续重装次数与下次允许检查的时间（提权窗口里的输入我们本来就看不到，必须退避，
// 否则会在「用户正在操作管理员程序」时每 2 秒重装一次）
static mut REINSTALLS: u32 = 0;
static mut NEXT_CHECK_TICK: u64 = 0;
const WM_TIMER_MSG: UINT = 0x0113;
const WATCHDOG_ID: usize = 0x4B44;
const CHECK_MS: u32 = 2000;
const SILENT_MS: u64 = 6000;
const BACKOFF_MS: u64 = 20000;
const MAX_REINSTALLS: u32 = 3;

fn emit_hook_state(state: &str, detail: &str) {
    emit_line(&format!(
        "{{\"type\":\"hook\",\"state\":\"{}\",\"detail\":\"{}\",\"time\":{}}}",
        state,
        json_escape(detail),
        now_ms()
    ));
}

unsafe fn modifier_flags() -> (bool, bool, bool, bool) {
    let ctrl = GetKeyState(0x11) < 0 || GetKeyState(0xA2) < 0 || GetKeyState(0xA3) < 0;
    let meta = GetKeyState(0x5B) < 0 || GetKeyState(0x5C) < 0;
    let shift = GetKeyState(0x10) < 0 || GetKeyState(0xA0) < 0 || GetKeyState(0xA1) < 0;
    let alt = GetKeyState(0x12) < 0 || GetKeyState(0xA4) < 0 || GetKeyState(0xA5) < 0;
    (ctrl, meta, shift, alt)
}

unsafe extern "system" fn keyboard_proc(nCode: c_int, wParam: WPARAM, lParam: LPARAM) -> LRESULT {
    if nCode >= HC_ACTION {
        // 只要回调进来了就说明钩子还活着（不管后面会不会因为节流/自动重复被丢弃）
        LAST_HOOK_TICK.set(GetTickCount64());
        let down = wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN;
        let up = wParam == WM_KEYUP || wParam == WM_SYSKEYUP;
        if down || up {
            let k = &*(lParam as *const KBDLLHOOKSTRUCT);
            let (keycode, label) = map_key(k.vkCode, k.scanCode, k.flags & LLKHF_EXTENDED != 0);
            let idx = (k.vkCode & 0xFF) as usize;
            let was_down = PRESSED.with(|p| p.borrow()[idx]);
            if down {
                // 低级钩子在长按自动重复时会持续回调，按 uiohook 语义只在按下沿发一次。
                // 但如果「上次按下」已经超过 1.5 秒还在收 down，说明 keyup 丢了（钩子被打断过），
                // 这时重新发一次，避免这个键永久失效。
                let now = now_ms();
                if was_down {
                    let last = LAST_DOWN.with(|t| t.borrow()[idx]);
                    if now.saturating_sub(last) < 1500 {
                        return CallNextHookEx(ptr::null_mut(), nCode, wParam, lParam);
                    }
                }
                PRESSED.with(|p| p.borrow_mut()[idx] = true);
                LAST_DOWN.with(|t| t.borrow_mut()[idx] = now);
                let (ctrl, meta, shift, alt) = modifier_flags();
                emit_keydown(keycode, label, ctrl, meta, shift, alt, now);
            } else {
                PRESSED.with(|p| p.borrow_mut()[idx] = false);
                emit_keyup(keycode, label, now_ms());
            }
        }
    }
    CallNextHookEx(ptr::null_mut(), nCode, wParam, lParam)
}

unsafe extern "system" fn mouse_proc(nCode: c_int, wParam: WPARAM, lParam: LPARAM) -> LRESULT {
    if nCode >= HC_ACTION && wParam == WM_MOUSEMOVE {
        LAST_HOOK_TICK.set(GetTickCount64());
        let m = &*(lParam as *const MSLLHOOKSTRUCT);
        let last = LAST_MOUSE.get();
        if m.pt.x != last.0 || m.pt.y != last.1 {
            LAST_MOUSE.set((m.pt.x, m.pt.y));
            let now = now_ms();
            // ~60Hz 节流：桌宠的跟随动画本来就只有 30fps，更高频只是白烧 CPU
            if now.saturating_sub(LAST_MOUSE_MS.get()) >= 16 {
                LAST_MOUSE_MS.set(now);
                // 屏幕绝对坐标（虚拟屏幕，多显示器可为负值）
                emit_mousemove(m.pt.x, m.pt.y, now);
            }
        }
    }
    CallNextHookEx(ptr::null_mut(), nCode, wParam, lParam)
}

unsafe fn install_hooks(hmod: HINSTANCE) -> (HHOOK, HHOOK) {
    (
        SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), hmod, 0),
        SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), hmod, 0),
    )
}

// 钩子存活检查：拿系统的「最后一次输入时刻」和我们最后一次收到回调的时刻比。
// 系统明明有新输入、我们却一个回调都没收到，只能是被摘了。
unsafe fn watchdog_check(hmod: HINSTANCE) {
    let now = GetTickCount64();
    if now < NEXT_CHECK_TICK {
        return;
    }
    let mut lii = LASTINPUTINFO { cbSize: mem::size_of::<LASTINPUTINFO>() as UINT, dwTime: 0 };
    if GetLastInputInfo(&mut lii) == 0 {
        return;
    }
    let last_input = lii.dwTime as u64;
    let last_hook = LAST_HOOK_TICK.get();
    // 系统最近有输入（且不是刚发生、可能还在路上的那种），但我们已经沉默超过阈值
    let silent = now.saturating_sub(last_hook);
    let input_after_hook = last_input > last_hook;
    let input_settled = now.saturating_sub(last_input) > 500;
    if !(input_after_hook && input_settled && silent > SILENT_MS) {
        return;
    }
    if REINSTALLS >= MAX_REINSTALLS {
        // 已经试到上限：多半是「当前前台是提权窗口」，我们的钩子按规定收不到。
        // 这时候继续重装只会一直惊动系统，标记一次降级后停下，等真的有事件再说。
        emit_hook_state("degraded", "连续重装仍未恢复，可能前台是管理员程序");
        NEXT_CHECK_TICK = now + u64::MAX / 2;
        return;
    }
    // 先在原线程上摘掉旧钩子再装新的：低级钩子的回调只会送到安装它的线程，
    // 换线程重装等于把回调送到一个没有消息循环的地方，会彻底变成收不到事件。
    if !HK.is_null() {
        UnhookWindowsHookEx(HK);
        HK = ptr::null_mut();
    }
    if !MH.is_null() {
        UnhookWindowsHookEx(MH);
        MH = ptr::null_mut();
    }
    let (kh, mh) = install_hooks(hmod);
    HK = kh;
    MH = mh;
    REINSTALLS += 1;
    LAST_HOOK_TICK.set(GetTickCount64());
    NEXT_CHECK_TICK = GetTickCount64() + BACKOFF_MS;
    if kh.is_null() || mh.is_null() {
        emit_hook_state("failed", "重新安装低级钩子失败");
    } else {
        emit_hook_state("reinstalled", "钩子无回调但系统有输入，已重装");
    }
}

unsafe fn run() {
    let hmod = GetModuleHandleW(ptr::null());
    let (kh, mh) = install_hooks(hmod);
    if kh.is_null() || mh.is_null() {
        eprintln!(
            "[keydog-input] SetWindowsHookExW 失败: keyboard={:?}, mouse={:?}",
            kh, mh
        );
        if !kh.is_null() {
            UnhookWindowsHookEx(kh);
        }
        if !mh.is_null() {
            UnhookWindowsHookEx(mh);
        }
        std::process::exit(1);
    }
    HK = kh;
    MH = mh;
    LAST_HOOK_TICK.set(GetTickCount64());
    emit_hook_state("installed", "低级钩子已安装");
    // 看门狗用 SetTimer 挂在同一个线程：消息由下面这个 GetMessageW 循环取出，
    // 于是重装钩子天然发生在安装它的线程上，不需要跨线程折腾。
    SetTimer(ptr::null_mut(), WATCHDOG_ID, CHECK_MS, ptr::null());
    let mut msg: MSG = mem::zeroed();
    loop {
        // 低级钩子的回调由安装钩子的这个线程/SMessage 分发，必须保留消息循环
        let r = GetMessageW(&mut msg, ptr::null_mut(), 0, 0);
        if r <= 0 {
            break;
        }
        if msg.message == WM_TIMER_MSG {
            watchdog_check(hmod);
        }
    }
    KillTimer(ptr::null_mut(), WATCHDOG_ID);
    UnhookWindowsHookEx(kh);
    UnhookWindowsHookEx(mh);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--selftest") {
        selftest();
        return;
    }
    unsafe { run() }
}
