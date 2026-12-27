// Headless desktop for the Remote Access agent. Only the agent owns the
// handshake, input validation, grant state, JPEG encoding and wire format.
package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"io"
	"os"
	"sync"

	"github.com/pulsatrixtechnologies/sagax-remote-access/internal/control"
	"github.com/pulsatrixtechnologies/sagax-remote-access/internal/inject"
)

type pipes struct {
	io.ReadCloser
	io.Writer
}

type desktop struct {
	mu     sync.Mutex
	marker image.Point
	tick   uint8
}

func (*desktop) AwaitView(context.Context) bool       { return true }
func (*desktop) Viewing() bool                        { return true }
func (*desktop) Record(kind string, _ map[string]any) { fmt.Fprintln(os.Stderr, "audit", kind) }
func (*desktop) Size() (int, int)                     { return 320, 200 }
func (d *desktop) Frame() (*image.RGBA, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	w, h := d.Size()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	d.tick ^= 64
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{32, 48, d.tick, 255}), image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(-10, -10, 11, 11).Add(d.marker), image.White, image.Point{}, draw.Src)
	return img, nil
}

// Observe only events that actually passed the agent's input guard.
func applied(e control.Event) { fmt.Fprintln(os.Stderr, "applied", e.Encode()) }
func (d *desktop) Move(x, y int) {
	d.mu.Lock()
	w, h := d.Size()
	d.marker = image.Pt(x*w/control.NormMax, y*h/control.NormMax)
	d.mu.Unlock()
	applied(control.Event{Kind: control.KindMove, X: x, Y: y})
}
func (*desktop) Button(b control.Button, down bool) {
	kind := control.KindUp
	if down {
		kind = control.KindDown
	}
	applied(control.Event{Kind: kind, Button: b})
}
func (*desktop) Wheel(n int) { applied(control.Event{Kind: control.KindWheel, Wheel: n}) }
func (*desktop) Key(vk int, down bool) {
	applied(control.Event{Kind: control.KindKey, VK: vk, Down: down})
}
func (*desktop) Text(s string) { applied(control.Event{Kind: control.KindText, Text: s}) }

func main() {
	d := &desktop{marker: image.Pt(160, 100)}
	err := control.Serve(context.Background(), pipes{os.Stdin, os.Stdout}, inject.NewGuard(d), d, d, control.StreamOptions{View: d})
	if err != nil {
		fmt.Fprintln(os.Stderr, "error", err)
		os.Exit(1)
	}
}
