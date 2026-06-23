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
%APPDATA%/douyin-desktop-lite/logs/app.jsonl
%APPDATA%/douyin-desktop-lite/logs/backend.jsonl
%APPDATA%/douyin-desktop-lite/logs/renderer.jsonl
%APPDATA%/douyin-desktop-lite/logs/error.jsonl
```

## 日志排查

桌面端日志采用 JSONL 结构化格式，单行就是一条事件，便于搜索、过滤和后续导入日志平台。

- `app.jsonl`：应用启动、窗口状态、IPC 调用耗时、设置读写等主进程事件
- `backend.jsonl`：Python 后端标准输出和错误输出
- `renderer.jsonl`：前端页面异常、接口失败和慢请求
- `error.jsonl`：所有错误级别事件的汇总

日志文件超过约 5MB 会自动滚动成带时间戳的归档文件。出于本项目的安全操作约束，程序不会自动批量删除旧日志。

## 当前边界

这不是 Douzy 的私有源码复刻，也不包含邀请码/授权系统。第一版使用公开后端已有能力，后续可以继续补：

- 内置登录窗口自动抓取 Cookie
- 下载历史 SQLite 页面
- 收藏/喜欢/关注同步
- 打包成 Windows 安装包
