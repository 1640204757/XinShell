package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app, err := NewApp()
	if err != nil {
		log.Fatalf("XinShell 初始化失败: %v", err)
	}

	err = wails.Run(&options.App{
		Title:            "XinShell",
		Width:            1360,
		Height:           860,
		MinWidth:         960,
		MinHeight:        640,
		Frameless:        true,
		BackgroundColour: &options.RGBA{R: 244, G: 246, B: 248, A: 1},
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "com.xinshell.desktop.single-instance",
			OnSecondInstanceLaunch: func(data options.SecondInstanceData) {
				if app.ctx != nil {
					runtime.WindowUnminimise(app.ctx)
					runtime.WindowShow(app.ctx)
				}
			},
		},
		AssetServer: &assetserver.Options{
			Assets:  assets,
			Handler: app.backgroundHandler(),
		},
		OnStartup:  app.startup,
		OnShutdown: app.shutdown,
		Bind: []interface{}{
			app,
		},
		Windows: &windows.Options{
			Theme: windows.Light,
		},
	})

	if err != nil {
		log.Fatalf("XinShell 启动失败: %v", err)
	}
}
