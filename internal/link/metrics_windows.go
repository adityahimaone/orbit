package link

import (
	"context"
	"os/exec"
	"syscall"
	"time"
	"unsafe"
)

var (
	memoryStatus = kernel32.NewProc("GlobalMemoryStatusEx")
	diskSpace    = kernel32.NewProc("GetDiskFreeSpaceExW")
	systemTimes  = kernel32.NewProc("GetSystemTimes")
	tickCount    = kernel32.NewProc("GetTickCount64")
)

// hide keeps a console window from flashing up every minute.
func hide(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }

func cpuTicks() (idle, total uint64, ok bool) {
	var i, k, u syscall.Filetime
	if r, _, _ := systemTimes.Call(uintptr(unsafe.Pointer(&i)), uintptr(unsafe.Pointer(&k)), uintptr(unsafe.Pointer(&u))); r == 0 {
		return 0, 0, false
	}
	n := func(f syscall.Filetime) uint64 { return uint64(f.HighDateTime)<<32 | uint64(f.LowDateTime) }
	return n(i), n(k) + n(u), true // kernel time includes idle time
}

// local asks Windows itself: starting PowerShell every minute would cost more than it tells.
func local(context.Context) Reading {
	var r Reading
	var mem struct {
		Length, Load                                                           uint32
		TotalPhys, AvailPhys, TotalPage, AvailPage, TotalVirt, AvailVirt, More uint64
	}
	mem.Length = uint32(unsafe.Sizeof(mem))
	if ok, _, _ := memoryStatus.Call(uintptr(unsafe.Pointer(&mem))); ok != 0 {
		r.Mem, r.MemTotal = pct(float64(mem.TotalPhys-mem.AvailPhys), float64(mem.TotalPhys)), mem.TotalPhys
	}
	var free, total uint64
	root, _ := syscall.UTF16PtrFromString(`C:\`)
	if ok, _, _ := diskSpace.Call(uintptr(unsafe.Pointer(root)), 0, uintptr(unsafe.Pointer(&total)), uintptr(unsafe.Pointer(&free))); ok != 0 {
		r.Disk, r.DiskTotal = pct(float64(total-free), float64(total)), total
	}
	if idle, all, ok := cpuTicks(); ok {
		time.Sleep(time.Second)
		if idle2, all2, ok := cpuTicks(); ok {
			r.CPU = pct(float64((all2-all)-(idle2-idle)), float64(all2-all))
		}
	}
	ms, _, _ := tickCount.Call()
	r.Uptime = int64(ms / 1000)
	return r
}
