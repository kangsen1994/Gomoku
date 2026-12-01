# 五子棋对战应用

单容器 Node.js 应用，同时提供静态前端与 WebSocket 服务，支持三种对局模式：**人机对战**、**局域网对战**、**联网对战**。三种模式共用同一套规则引擎与胜负判定。

## 快速开始

### Docker（推荐）

```bash
docker build -t gomoku .
docker run -p 8080:8080 -p 41235:41235/udp gomoku
```

浏览器访问 `http://<主机IP>:8080/` 进入主页。

### 本地运行

```bash
npm install
npm start
```

访问 `http://localhost:8080/`。

## 模式说明

- **人机对战**：玩家执黑先手，AI 执白；简单 / 普通 / 困难三档难度，可随时重开或切换难度（切换即重开）。
- **局域网对战**：两台设备处于同一局域网。房主创建房间得到 6 位房间码，对手输入房间码加入；支持 UDP 广播自动发现房间，也可手动输入服务器 `IP:端口` 兜底。
- **联网对战**：无需注册，输入昵称 + 6 位房间码即可加入。支持 30 秒断线重连并恢复当前棋局，超时判负。

## 对局规则

- 15×15 棋盘，黑先，横 / 竖 / 两斜任一方向连续五子即胜，无禁手。
- 支持认输、求和（对方同意即和棋）、悔棋（每方每局 3 次；联机 / 局域网需对方同意，人机由后端直接处理）。
- 棋盘下满且无五连判和棋。
- 非法落子（越界、已有棋子、非本方回合）由服务端拒绝并提示。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP + WebSocket 端口 |
| `LAN_PORT` | `41235` | UDP 局域网发现端口 |
| `RECONNECT_WINDOW_MS` | `30000` | 断线重连窗口（毫秒） |
| `LAN_ADDRESS` | 自动探测 | 对外广播的局域网 IP |

## 测试

```bash
npm test
```

覆盖规则引擎、AI 难度与耗时、房间联机 / 断线重连、UDP 发现。

## 目录结构

```
server.js              # HTTP 静态 + WebSocket + UDP 发现入口
src/engine/board.js    # 棋盘表示
src/engine/rules.js    # 落子校验、五连判定、悔棋
src/engine/aiCore.js   # 棋型评估 + alpha-beta 搜索
src/engine/aiWorker.js # worker_threads 搜索执行器
src/engine/ai.js       # AI 调用封装
src/rooms/roomManager.js # 房间 / 座位 / 断线重连状态机
src/net/protocol.js    # 消息校验
src/net/lan.js         # UDP 广播发现
public/                # 前端页面与资源
test/                  # node --test 测试
```

## 限制

- 首版不含观战、排行榜、ELO、账号体系、自动匹配、大厅与对局历史长期存储。
- 状态全部在内存，服务重启后对局丢失（断线重连窗口内除外）。
- 部分路由器 / 网段会拦截 UDP 广播，此时请使用手动 `IP:端口` 方式。
