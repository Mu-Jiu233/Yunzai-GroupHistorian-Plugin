# 群史官 - 云崽Bot插件

> 静默记录群聊，自动生成每日/每月/每年总结
>
> 作者：沐久

## 功能特性

- 🤫 **静默记录** - 不打扰群友，自动记录所有群聊内容
- 📅 **每日总结** - 每天00:00整理，09:00发送昨日总结
- 📆 **每月总结** - 每月1日发送上月精彩回顾
- 🎉 **年终总结** - 每年1月1日发送年度数据报告
- 🤖 **AI智能** - 支持接入免费AI API生成精彩总结
- ⚙️ **锅巴兼容** - 支持锅巴插件可视化配置

## 安装方式

### 方式一：直接下载

1. 下载本仓库
2. 将 `chat-summary` 文件夹复制到 `Yunzai-Bot/plugins/` 目录下
3. 重启Bot即可

### 方式二：Git克隆

```bash
cd Yunzai-Bot/plugins/
git clone https://github.com/Mu-Jiu233/yunzai-group-historian.git chat-summary
```

## 配置说明

### 依赖安装

```bash
cd Yunzai-Bot/plugins/chat-summary
npm install js-yaml
```

### AI API配置

编辑 `config/application.yaml` 或使用锅巴插件界面配置：

```yaml
ai:
  enabled: true
  apiUrl: 'https://api.siliconflow.cn/v1/chat/completions'
  apiKey: 'your-api-key-here'  # 替换为你的API密钥
  model: 'Qwen/Qwen2.5-7B-Instruct'
```

推荐使用 [硅基流动](https://www.siliconflow.cn/) 免费API。

### 基础配置

```yaml
# 是否启用
enabled: true

# 要记录的群ID（留空记录所有群）
groups: []

# 排除的群ID
excludedGroups: []
```

## 使用命令

| 命令 | 说明 |
|------|------|
| `#查看今日总结` | 查看今天的聊天统计 |
| `#查看总结` | 查看昨日总结 |
| `#查看总结 2024-01-01` | 查看指定日期总结 |
| `#总结帮助` | 显示帮助信息 |

## 定时任务

| 时间 | 任务 |
|------|------|
| 每天 00:00 | 整理当日聊天记录 |
| 每天 09:00 | 发送昨日总结到群 |
| 每月 1日 09:00 | 发送上月总结 |
| 每年 1月1日 09:00 | 发送年终总结 |

## 锅巴插件支持

本插件支持 [锅巴插件](https://gitee.com/xiaoye12123/guoba-plugin) 可视化管理，可在锅巴管理界面直接配置所有选项。

## License

MIT License
