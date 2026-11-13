<div align="center">

# Clayton

[English](README.md) · **简体中文**

### 让 Linux 终端随时在手边。

在手机或另一台电脑上打开 Claude Code 会话,或者任何终端程序。

</div>

你的编码 Agent 正在 Linux 机器的终端里工作。Clayton 把这个终端原样放进浏览器,你在哪里都能查看进度、回答提示、给出下一步指令,回到桌前再接着用。

Clayton 之于终端,就像 [Morty](https://github.com/portalcrew/morty) 之于 Agent 对话。Morty 把对话重新渲染成聊天界面;Clayton 直接传输终端本身。任何全屏终端程序都能用:Claude Code、Codex、vim、htop、普通 shell。

## 怎么用

```sh
clayton share --relay https://<你的-clayton-地址> -- claude
```

1. `clayton share` 在你的机器上用一个终端运行命令,并打印链接和二维码。
2. 在手机或另一台电脑上打开链接,就能实时看到同一个终端并在里面输入。
3. 两边都可以继续用。终端尺寸跟随你最近一次使用的屏幕。

授权期限、撤销访问和已知限制见[使用指南](docs/GUIDE.md)(英文)。

## 功能

- **真实的终端,不是重新渲染。** 浏览器用 xterm.js 绘制终端的原始输出,颜色、光标移动和全屏程序都和本地一样。
- **完整交互。** 可以输入、粘贴;手机键盘缺少的 Esc、Tab、Shift+Tab、Ctrl-C 和方向键放在快捷键栏里。
- **一个终端,多块屏幕。** 多台设备可以同时查看和输入。后加入的设备从当前画面开始。断线会自动重连。
- **不需要开放入站端口。** 你的机器和浏览器都主动连到 Cloudflare Durable Object 上的中继,在 NAT 和防火墙后面也能用。
- **访问权限由你控制。** 分享链接 10 分钟内有效,只能在一台设备上用一次。设备的访问期限由你选择,`clayton revoke-all-access` 可以一次性全部撤销。

## 你的数据

- **终端内容端到端加密。** 密钥只在你的机器和浏览器里。中继只转发密文,不保存副本;它仍能看到路由元数据,比如设备何时连接、流量大小。
- **机器的身份凭据只留在你的机器上,** 保存在只有你的账户能读的文件里。
- **把分享链接当作密码对待。** 打开它的人可以在你的终端里输入。

完整的信任模型见 [SECURITY.md](SECURITY.md)(英文)。

## 不做什么

- 图形桌面共享,以及 macOS 或 Windows 终端。
- 云端沙箱。Clayton 是通往你自己机器上终端的窗口;机器关机或离线时,没有东西可以打开。

## 安全

发现漏洞请私下报告,方法见 [SECURITY.md](SECURITY.md)。请不要为安全问题开公开 issue。

## 许可证

[Apache License 2.0](LICENSE)。
