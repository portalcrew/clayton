<div align="center">

# Clayton

[English](README.md) · **简体中文**

### 离开桌前,工作照常推进。

在任何浏览器里继续 Claude Code、Codex 或任何终端程序。

[开始连接](#一句提示然后拿起手机) · [使用指南](docs/GUIDE.md)(英文) · [参与贡献](docs/CONTRIBUTING.md)(英文)

</div>

你的 Agent 正在电脑上的终端里工作。Clayton 把这个终端放到你的手机、平板或另一块屏幕上,你在哪里都能查看进度、给出下一步指令。

Clayton 和 [Morty](https://github.com/portalcrew/morty) 是同一目标的姊妹项目。Morty 把支持的 Agent 呈现为聊天界面;Clayton 直接传输终端本身,所以任何 Agent 或终端程序都能用。

## 随时掌握进展

- **实时看到工作过程。** 真实的终端,颜色和全屏程序原样呈现。Claude Code 等会报告状态的程序,会显示它在工作、已完成,还是在等你。
- **让工作继续推进。** 在输入框里用手机键盘、输入法或语音写好再发送;Esc、Tab、Ctrl-C 和方向键在快捷键栏里一点即可。用 **Files** 在电脑和浏览器之间传文件。
- **换块屏幕,上下文不丢。** 可以开多个终端,多台设备同时查看,回到桌前接着用。

## 你的 Agent,你的环境

项目、工具和已登录的 Agent 都留在你的 Linux、macOS 或 Windows 电脑上。Clayton 只是一扇通往它终端的浏览器窗口。需要时可以分享给某个人或 AI agent,用完随时撤销。

## 一句提示,然后拿起手机

打开你的 Clayton 站点复制设置提示,或把下面这段粘贴给你的 AI agent:

```text
Fetch https://<your-clayton-origin>/doc/setup.md and complete the Clayton setup for me.
You may install missing prerequisites and share this computer.
```

打开它返回的链接,或用手机扫描二维码即可,不需要安装 App。

更喜欢命令行?一步分享这台电脑并启动程序:

```sh
npx @portalcrew/clayton@latest share --relay https://<your-clayton-origin> -- claude
```

## 你需要

- 电脑上装有 **Node.js 22.19+(22.x)或 24.20+(24.x)**
- 电脑**保持唤醒并在线**。Clayton 是通往你自己电脑的窗口,不是云端沙箱。

## 停止 Clayton

`npx @portalcrew/clayton@latest stop` 停止后台进程,并结束它终端里运行的程序。
`npx @portalcrew/clayton@latest revoke-all-access` 一次性撤销所有链接和设备的访问权。

## 你的数据

- **端到端加密。** 终端内容和文件传输在你的电脑与浏览器之间加密。中继只转发密文,不保存副本;它仍能看到路由元数据。
- **电脑的身份凭据只留在你的电脑上,** 保存在只有你的账户能读的文件里。
- **把分享链接当作密码对待。** 打开它的人可以在你的终端里输入。

完整的信任模型见 [SECURITY.md](SECURITY.md)(英文),授权期限和已知限制见[使用指南](docs/GUIDE.md)(英文)。

## 安全

发现漏洞请私下报告,方法见 [SECURITY.md](SECURITY.md)。请不要为安全问题开公开 issue。

## 许可证

[MIT 许可证](LICENSE)。
