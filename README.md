# Douyin Desktop Lite

一个基于公开 `jiji262/douyin-downloader` 后端的本地桌面壳。

## 已有功能

- 自动启动本地 Python REST 后端
- 粘贴一个或多个抖音链接并提交下载
- 查看最近任务状态
- 设置下载目录、并发数、重试次数、附加资源
- 保存 Cookie 字段到本地配置
- 查看后端运行日志

## 启动

```powershell
npm run dev
```

如果只想运行构建后的界面：

```powershell
npm run build
npm start
```

## 后端位置

默认复用根目录下的参考项目：

```text
../参考资料/douyin-downloader
```

启动时会在应用数据目录生成：

```text
%APPDATA%/douyin-desktop-lite/config.yml
%APPDATA%/douyin-desktop-lite/settings.json
%APPDATA%/douyin-desktop-lite/runtime.log
```

## 当前边界

这不是 Douzy 的私有源码复刻，也不包含邀请码/授权系统。第一版使用公开后端已有能力，后续可以继续补：

- 内置登录窗口自动抓取 Cookie
- 下载历史 SQLite 页面
- 收藏/喜欢/关注同步
- 打包成 Windows 安装包
