package media

import (
	"io/fs"
	"syscall"
)

// LinkCount returns how many hard links point at the file info describes, or 1
// when the platform does not say.
func LinkCount(info fs.FileInfo) int64 {
	if st, ok := info.Sys().(*syscall.Stat_t); ok && st.Nlink > 0 {
		return int64(st.Nlink)
	}
	return 1
}
