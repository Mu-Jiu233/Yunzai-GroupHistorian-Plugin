# 群史官 - 云崽Bot插件开发指南

> 作者：沐久
> 功能：静默记录群聊 → 每日/每月/每年自动总结 → 定时发送

---

## 一、插件基础结构

### 1.1 插件文件位置

```
Yunzai-Bot/plugins/  ← 插件存放目录
└── chat-summary/   ← 群史官插件文件夹
    ├── index.js    ← 主入口文件
    └── config/     ← 配置文件目录
        └── config.yaml
```

### 1.2 插件主文件 (index.js)

```javascript
import plugin from '../../lib/plugins/plugin.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export class GroupHistorian extends plugin {
  constructor() {
    super({
      name: '群史官',
      dsc: '群聊记录与总结 | 作者：沐久',
      event: 'message',
      priority: 9999,  // 低优先级，确保其他命令先执行
      rule: [
        {
          reg: '^#查看今日总结$',
          fnc: 'viewTodaySummary',
          permission: 'all'
        },
        {
          reg: '^#查看总结',
          fnc: 'viewSummary',
          permission: 'all'
        },
        {
          reg: '^#总结帮助$',
          fnc: 'showHelp',
          permission: 'all'
        }
      ],
      task: [
        {
          name: '每日聊天整理',
          cron: '0 0 0 * * *',      // 每天00:00整理前一天的聊天
          fnc: 'processDailyChat',
          log: true
        },
        {
          name: '发送每日总结',
          cron: '0 0 9 * * *',      // 每天09:00发送昨日总结
          fnc: 'sendDailySummary',
          log: true
        },
        {
          name: '发送每月总结',
          cron: '0 0 9 1 * *',      // 每月1日09:00发送上月总结
          fnc: 'sendMonthlySummary',
          log: true
        },
        {
          name: '发送年终总结',
          cron: '0 0 9 1 1 *',      // 每年1月1日09:00发送去年总结
          fnc: 'sendYearlySummary',
          log: true
        }
      ]
    })

    // 初始化配置
    this.config = this.loadConfig()
  }

  /**
   * 加载配置文件
   */
  loadConfig() {
    const configPath = path.join(__dirname, 'config/config.yaml')
    try {
      if (fs.existsSync(configPath)) {
        const yaml = require('js-yaml')
        const content = fs.readFileSync(configPath, 'utf8')
        return yaml.load(content)
      }
    } catch (e) {
      logger.error(`[群聊总结] 配置文件加载失败: ${e.message}`)
    }
    
    // 默认配置
    return {
      // 是否启用 (true/false)
      enabled: true,
      // 记录哪些群 (留空则记录所有群)
      groups: [],
      // 不记录的群ID列表
      excludedGroups: [],
      // 每条消息最大字数限制
      maxMsgLength: 500,
      // AI总结API配置
      ai: {
        enabled: true,
        apiUrl: 'https://api.example.com/v1/chat/completions',
        apiKey: 'your-api-key',
        model: 'gpt-3.5-turbo',
        maxTokens: 1000
      }
    }
  }

  // ==================== 核心功能：静默记录群消息 ====================

  /**
   * 静默记录群聊消息
   * 这个方法通过 accept() 拦截所有群消息并记录
   */
  async accept() {
    // 过滤非群聊消息
    if (!this.e.isGroup) return
    
    // 过滤配置中排除的群
    if (this.config.excludedGroups.includes(this.e.group_id)) return
    
    // 过滤，只记录配置的群（如果配置了的话）
    if (this.config.groups.length > 0 && 
        !this.config.groups.includes(this.e.group_id)) return
    
    // 过滤机器人自己的消息
    if (this.e.user_id == this.e.self_id) return
    
    // 记录消息
    await this.recordMessage()
    
    // 返回 false 表示不阻止后续处理（但实际上这里没有匹配的命令所以不会有问题）
    return false
  }

  /**
   * 记录单条消息到存储
   */
  async recordMessage() {
    const now = new Date()
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const timeKey = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    
    // 构建消息对象
    const msgRecord = {
      time: timeKey,
      userId: this.e.user_id,
      userName: this.e.sender?.nickname || '未知用户',
      message: this.e.msg,
      groupId: this.e.group_id,
      groupName: this.e.group_name || '未知群'
    }

    // Redis存储 - 使用列表结构
    const redisKey = `chatlog:group:${this.e.group_id}:date:${dateKey}`
    
    try {
      // 获取现有记录
      let records = await redis.get(redisKey)
      if (records) {
        records = JSON.parse(records)
      } else {
        records = []
      }
      
      // 添加新消息
      records.push(msgRecord)
      
      // 限制存储量（最多保存10000条/群/天）
      if (records.length > 10000) {
        records = records.slice(-10000)
      }
      
      // 写回Redis，设置24小时过期
      await redis.set(redisKey, JSON.stringify(records), { EX: 86400 })
      
      // 同时更新群活跃时间索引
      const groupIndexKey = `chatlog:groups:date:${dateKey}`
      let groupIndex = await redis.get(groupIndexKey)
      if (groupIndex) {
        groupIndex = JSON.parse(groupIndex)
      } else {
        groupIndex = []
      }
      if (!groupIndex.includes(this.e.group_id)) {
        groupIndex.push(this.e.group_id)
        await redis.set(groupIndexKey, JSON.stringify(groupIndex), { EX: 86400 * 2 })
      }
      
    } catch (e) {
      logger.error(`[群聊总结] 记录消息失败: ${e.message}`)
    }
  }

  // ==================== 定时任务：每日聊天整理 ====================

  /**
   * 每天00:00执行：整理前一天的聊天记录
   * 为AI总结做准备
   */
  async processDailyChat() {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    
    logger.info(`[群聊总结] 开始整理 ${dateKey} 的聊天记录`)
    
    // 获取所有活跃群
    const groupIndexKey = `chatlog:groups:date:${dateKey}`
    let groupList = await redis.get(groupIndexKey)
    
    if (!groupList) {
      logger.info(`[群聊总结] ${dateKey} 没有聊天记录`)
      return
    }
    
    groupList = JSON.parse(groupList)
    
    for (const groupId of groupList) {
      await this.prepareDailySummary(groupId, dateKey)
    }
    
    logger.info(`[群聊总结] ${dateKey} 聊天记录整理完成`)
  }

  /**
   * 为指定群准备每日总结
   */
  async prepareDailySummary(groupId, dateKey) {
    const redisKey = `chatlog:group:${groupId}:date:${dateKey}`
    let records = await redis.get(redisKey)
    
    if (!records) return
    
    records = JSON.parse(records)
    if (records.length < 5) {
      // 消息太少，跳过总结
      logger.info(`[群聊总结] 群 ${groupId} 在 ${dateKey} 消息太少，跳过`)
      return
    }
    
    // 生成AI总结（如果启用）
    let summary = null
    if (this.config.ai?.enabled) {
      summary = await this.generateSummary(records, 'daily', dateKey)
    } else {
      // 不使用AI时，生成简单的统计摘要
      summary = this.generateSimpleSummary(records, dateKey)
    }
    
    // 存储总结结果
    const summaryKey = `summary:daily:${groupId}:${dateKey}`
    await redis.set(summaryKey, JSON.stringify({
      date: dateKey,
      groupId: groupId,
      messageCount: records.length,
      participantCount: new Set(records.map(r => r.userId)).size,
      summary: summary,
      createdAt: new Date().toISOString()
    }), { EX: 86400 * 90 })  // 保存90天
    
    logger.info(`[群聊总结] 群 ${groupId} 的 ${dateKey} 总结已生成`)
  }

  /**
   * 调用AI生成总结
   */
  async generateSummary(records, type, dateKey) {
    const aiConfig = this.config.ai
    
    // 构建提示词
    const prompt = this.buildSummaryPrompt(records, type, dateKey)
    
    try {
      const response = await fetch(aiConfig.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${aiConfig.apiKey}`
        },
        body: JSON.stringify({
          model: aiConfig.model,
          messages: [
            { role: 'system', content: '你是一个群聊总结助手，请用简洁有趣的语言总结群聊内容。' },
            { role: 'user', content: prompt }
          ],
          max_tokens: aiConfig.maxTokens,
          temperature: 0.7
        })
      })
      
      if (!response.ok) {
        throw new Error(`API请求失败: ${response.status}`)
      }
      
      const data = await response.json()
      return data.choices[0]?.message?.content || '总结生成失败'
      
    } catch (e) {
      logger.error(`[群聊总结] AI总结失败: ${e.message}`)
      return this.generateSimpleSummary(records, dateKey)
    }
  }

  /**
   * 构建总结提示词
   */
  buildSummaryPrompt(records, type, dateKey) {
    const messageText = records.map(r => `[${r.time}] ${r.userName}: ${r.message}`).join('\n')
    
    let typePrompt = ''
    switch (type) {
      case 'daily':
        typePrompt = '请总结这一天群聊的主要话题、热门讨论和值得记录的事情。'
        break
      case 'monthly':
        typePrompt = '请总结这个月群聊的整体情况，包括主要话题、活跃成员、重要事件等。'
        break
      case 'yearly':
        typePrompt = '请总结这一年来群聊的发展变化，包括话题演变、成员变化、重要里程碑等。'
        break
    }
    
    return `日期：${dateKey}
消息数量：${records.length}条
参与人数：${new Set(records.map(r => r.userId)).size}人

以下是当天的群聊记录：
${messageText}

${typePrompt}

请用简洁有趣的语言总结，大约200-500字。`
  }

  /**
   * 生成简单统计摘要（不使用AI时）
   */
  generateSimpleSummary(records, dateKey) {
    // 统计消息数量最多的用户
    const userCounts = {}
    records.forEach(r => {
      userCounts[r.userId] = (userCounts[r.userId] || 0) + 1
    })
    const topUsers = Object.entries(userCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, count]) => records.find(r => r.userId == id).userName)
    
    return `📊 ${dateKey} 群聊统计\n\n` +
      `• 总消息数：${records.length}条\n` +
      `• 参与人数：${Object.keys(userCounts).length}人\n` +
      `• 活跃用户：${topUsers.join('、')}\n\n` +
      `💬 最近5条消息：\n` +
      records.slice(-5).map(r => `${r.time} ${r.userName}: ${r.message}`).join('\n')
  }

  // ==================== 定时任务：发送每日总结 ====================

  /**
   * 每天09:00发送昨日总结
   */
  async sendDailySummary() {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    
    logger.info(`[群聊总结] 正在发送 ${dateKey} 的每日总结`)
    
    // 获取所有需要发送的群
    // 从昨天的群活跃列表获取
    const groupIndexKey = `chatlog:groups:date:${dateKey}`
    let groupList = await redis.get(groupIndexKey)
    
    if (!groupList) return
    
    groupList = JSON.parse(groupList)
    
    for (const groupId of groupList) {
      const summaryKey = `summary:daily:${groupId}:${dateKey}`
      let summaryData = await redis.get(summaryKey)
      
      if (!summaryData) continue
      
      summaryData = JSON.parse(summaryData)
      
      // 发送总结到群
      const msg = `🌅 早安！昨日(${dateKey})群聊总结来啦~\n\n` +
        `📊 昨日数据：${summaryData.messageCount}条消息，${summaryData.participantCount}人参与\n\n` +
        `📝 总结：\n${summaryData.summary}`
      
      try {
        await Bot.sendGroupMsg(groupId, msg)
        await new Promise(resolve => setTimeout(resolve, 1000))  // 避免发送太快
      } catch (e) {
        logger.error(`[群聊总结] 发送总结到群 ${groupId} 失败: ${e.message}`)
      }
    }
  }

  // ==================== 定时任务：发送每月总结 ====================

  /**
   * 每月1日发送上月总结
   */
  async sendMonthlySummary() {
    const now = new Date()
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const monthKey = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`
    
    logger.info(`[群聊总结] 正在发送 ${monthKey} 的月度总结`)
    
    // 汇总整月的每日总结
    const summaryList = []
    const daysInMonth = new Date(lastMonth.getFullYear(), lastMonth.getMonth() + 1, 0).getDate()
    
    for (let day = 1; day <= daysInMonth; day++) {
      const dateKey = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const groupIndexKey = `chatlog:groups:date:${dateKey}`
      
      let groupList = await redis.get(groupIndexKey)
      if (!groupList) continue
      
      groupList = JSON.parse(groupList)
      
      for (const groupId of groupList) {
        const summaryKey = `summary:daily:${groupId}:${dateKey}`
        let data = await redis.get(summaryKey)
        if (data) {
          data = JSON.parse(data)
          summaryList.push(data)
        }
      }
    }
    
    if (summaryList.length === 0) {
      logger.info(`[群聊总结] ${monthKey} 没有聊天记录`)
      return
    }
    
    // 按群分组发送
    const byGroup = {}
    summaryList.forEach(s => {
      if (!byGroup[s.groupId]) byGroup[s.groupId] = []
      byGroup[s.groupId].push(s)
    })
    
    for (const [groupId, summaries] of Object.entries(byGroup)) {
      const totalMessages = summaries.reduce((sum, s) => sum + s.messageCount, 0)
      const totalParticipants = summaries.reduce((sum, s) => sum + s.participantCount, 0)
      const avgMessages = Math.round(totalMessages / summaries.length)
      
      const msg = `📅 ${monthKey} 月度总结来啦~\n\n` +
        `📊 本月数据：\n` +
        `• 总消息数：${totalMessages}条\n` +
        `• 活跃天数：${summaries.length}天\n` +
        `• 日均消息：${avgMessages}条\n` +
        `• 累计参与人数：${totalParticipants}人\n\n` +
        `📝 本月精彩回顾：\n` +
        summaries.slice(0, 5).map((s, i) => `${i + 1}. ${s.date}: ${s.summary.substring(0, 50)}...`).join('\n')
      
      try {
        await Bot.sendGroupMsg(parseInt(groupId), msg)
        await new Promise(resolve => setTimeout(resolve, 1000))
      } catch (e) {
        logger.error(`[群聊总结] 发送月总结到群 ${groupId} 失败`)
      }
    }
  }

  // ==================== 定时任务：发送年终总结 ====================

  /**
   * 每年1月1日发送去年年终总结
   */
  async sendYearlySummary() {
    const now = new Date()
    const lastYear = now.getFullYear() - 1
    const yearKey = `${lastYear}`
    
    logger.info(`[群聊总结] 正在生成 ${yearKey} 年的年终总结`)
    
    // 收集全年数据（这里简化处理，实际可能需要更高效的方式）
    const monthlySummaries = []
    
    for (let month = 1; month <= 12; month++) {
      const monthKey = `${lastYear}-${String(month).padStart(2, '0')}`
      const daysInMonth = new Date(lastYear, month, 0).getDate()
      
      for (let day = 1; day <= daysInMonth; day++) {
        const dateKey = `${lastYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        const groupIndexKey = `chatlog:groups:date:${dateKey}`
        
        let groupList = await redis.get(groupIndexKey)
        if (!groupList) continue
        
        groupList = JSON.parse(groupList)
        
        for (const groupId of groupList) {
          const summaryKey = `summary:daily:${groupId}:${dateKey}`
          let data = await redis.get(summaryKey)
          if (data) {
            monthlySummaries.push(JSON.parse(data))
          }
        }
      }
    }
    
    if (monthlySummaries.length === 0) return
    
    // 生成年度统计
    const byGroup = {}
    monthlySummaries.forEach(s => {
      if (!byGroup[s.groupId]) byGroup[s.groupId] = { messages: 0, days: 0, participants: new Set() }
      byGroup[s.groupId].messages += s.messageCount
      byGroup[s.groupId].days++
    })
    
    // 发送年终总结
    for (const [groupId, stats] of Object.entries(byGroup)) {
      const msg = `🎉 ${yearKey} 年终总结来啦~\n\n` +
        `📊 年度数据：\n` +
        `• 全年消息：${stats.messages}条\n` +
        `• 活跃天数：${stats.days}天\n` +
        `• 日均消息：${Math.round(stats.messages / stats.days)}条\n\n` +
        `🎊 感谢大家又一年的陪伴！\n` +
        `新的一年也要一起聊天呀~\n\n` +
        `—— 您的群聊记录助手`
      
      try {
        await Bot.sendGroupMsg(parseInt(groupId), msg)
        await new Promise(resolve => setTimeout(resolve, 2000))
      } catch (e) {
        logger.error(`[群聊总结] 发送年终总结到群 ${groupId} 失败`)
      }
    }
  }

  // ==================== 用户命令 ====================

  /**
   * 查看今日总结
   */
  async viewTodaySummary() {
    const today = new Date()
    const dateKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    
    const redisKey = `chatlog:group:${this.e.group_id}:date:${dateKey}`
    let records = await redis.get(redisKey)
    
    if (!records) {
      await this.reply('今日还没有聊天记录哦~')
      return
    }
    
    records = JSON.parse(records)
    const summary = this.generateSimpleSummary(records, dateKey)
    
    await this.reply(summary)
    return true
  }

  /**
   * 查看指定日期总结
   */
  async viewSummary() {
    // 解析日期参数
    const match = this.e.msg.match(/^#查看总结\s*(.+)?$/)
    let dateKey
    
    if (match && match[1]) {
      // 解析用户输入的日期
      dateKey = this.parseDateInput(match[1])
      if (!dateKey) {
        await this.reply('日期格式不正确，请使用：#查看总结 2024-01-01 或 #查看总结 2024-01')
        return true
      }
    } else {
      // 默认查看昨日
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    }
    
    // 获取总结
    const summaryKey = `summary:daily:${this.e.group_id}:${dateKey}`
    let summaryData = await redis.get(summaryKey)
    
    if (summaryData) {
      summaryData = JSON.parse(summaryData)
      const msg = `📋 ${dateKey} 群聊总结\n\n` +
        `📊 消息数：${summaryData.messageCount}条\n` +
        `👥 参与人数：${summaryData.participantCount}人\n\n` +
        `📝 ${summaryData.summary}`
      
      await this.reply(msg)
    } else {
      await this.reply(`抱歉，没有找到 ${dateKey} 的总结记录`)
    }
    
    return true
  }

  /**
   * 解析日期输入
   */
  parseDateInput(input) {
    // 支持格式：2024-01-01, 2024-01, 今天, 昨天, 上个月
    const today = new Date()
    
    if (input === '今天') {
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    }
    
    if (input === '昨天') {
      today.setDate(today.getDate() - 1)
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    }
    
    if (input === '上月' || input === '上个月') {
      today.setMonth(today.getMonth() - 1)
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
    }
    
    // 尝试解析日期格式
    const dateRegex = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/
    const match = input.match(dateRegex)
    
    if (match) {
      return input
    }
    
    return null
  }

  /**
   * 显示帮助
   */
  async showHelp() {
    const helpMsg = `📖 群聊总结插件使用指南\n\n` +
      `【定时功能】\n` +
      `• 每天00:00 自动整理当日聊天\n` +
      `• 每天09:00 发送昨日总结\n` +
      `• 每月1日 发送上月总结\n` +
      `• 每年1月1日 发送年终总结\n\n` +
      `【用户命令】\n` +
      `• #查看今日总结 - 查看今天的聊天统计\n` +
      `• #查看总结 - 查看昨日总结\n` +
      `• #查看总结 2024-01-01 - 查看指定日期\n` +
      `• #查看总结 2024-01 - 查看整月总结\n` +
      `• #总结帮助 - 显示本帮助\n\n` +
      `💡 发送命令即可使用~`
    
    await this.reply(helpMsg)
    return true
  }
}
```

### 1.3 配置文件 (config/config.yaml)

```yaml
# 群聊总结插件配置

# 是否启用插件
enabled: true

# 要记录的群ID列表（留空则记录所有群）
# groups:
#   - 123456789
#   - 987654321

# 不记录的群ID列表（优先级更高）
excludedGroups: []

# 消息记录设置
record:
  # 每条消息最大字数限制（超过截断）
  maxMsgLength: 500
  # 单群单日最大存储条数
  maxPerGroupPerDay: 10000

# AI 总结设置
ai:
  # 是否启用AI总结
  enabled: true
  # API地址（可使用硅基流动、智谱等）
  apiUrl: 'https://api.siliconflow.cn/v1/chat/completions'
  # API密钥
  apiKey: 'your-api-key'
  # 模型名称
  model: 'Qwen/Qwen2.5-7B-Instruct'
  # 最大生成token数
  maxTokens: 1000
  # 温度参数（0-1，越高越随机）
  temperature: 0.7
```

---

## 二、关键技术点详解

### 2.1 静默记录所有群消息

云崽插件中，可以通过以下方式实现静默记录：

**方式一：使用 accept() 方法（推荐）**
```javascript
// accept() 会在每条消息时执行，但不触发正则匹配
async accept() {
  if (!this.e.isGroup) return false
  // 记录消息...
  return false  // 返回false确保消息继续正常处理
}
```

**方式二：使用空正则**
```javascript
rule: [
  {
    reg: '.*',  // 匹配所有消息
    fnc: 'recordAll',
    permission: 'all'
  }
]

async recordAll() {
  // 不回复，只记录
  await this.recordMessage()
  return false  // 返回false使消息继续传递
}
```

### 2.2 Redis 数据存储

```javascript
// 基本操作
await redis.set('key', 'value')
await redis.set('key', 'value', { EX: 3600 })  // 1小时过期
let value = await redis.get('key')
await redis.del('key')

// 列表操作（适合存储消息数组）
let list = await redis.get('key')
if (!list) list = []
list.push(newItem)
await redis.set('key', JSON.stringify(list), { EX: 86400 })

// 集合操作（适合去重统计）
await redis.sAdd('setKey', member)
await redis.sMembers('setKey')
```

### 2.3 定时任务 Cron 表达式

```
格式：秒 分 时 日 月 星期
```

| 表达式 | 含义 |
|--------|------|
| `0 0 0 * * *` | 每天00:00 |
| `0 0 9 * * *` | 每天09:00 |
| `0 0 9 1 * *` | 每月1日09:00 |
| `0 0 9 1 1 *` | 每年1月1日09:00 |
| `0 */5 * * * *` | 每5分钟 |

### 2.4 AI API 调用示例

使用硅基流动免费API：
```javascript
const response = await fetch('https://api.siliconflow.cn/v1/chat/completions', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer your-api-key'
  },
  body: JSON.stringify({
    model: 'Qwen/Qwen2.5-7B-Instruct',
    messages: [
      { role: 'system', content: '你是群聊总结助手' },
      { role: 'user', content: '请总结以下聊天记录...' }
    ],
    max_tokens: 1000
  })
})
const data = await response.json()
```

---

## 三、安装步骤

1. **克隆/下载插件到 plugins 目录**
   ```bash
   cd Yunzai-Bot/plugins
   git clone https://github.com/your-repo/chat-summary.git
   ```

2. **安装依赖（如需要）**
   ```bash
   npm install js-yaml
   ```

3. **配置 API 密钥**
   编辑 `config/config.yaml`，填入你的 AI API 密钥

4. **重启 Yunzai-Bot**
   ```bash
   # 重启机器人
   npm restart
   ```

5. **测试功能**
   - 发送 `#总结帮助` 查看帮助
   - 等待定时任务执行，或手动触发

---

## 四、注意事项

1. **隐私合规**：记录群聊前请确保群友知情，或仅记录必要的统计信息
2. **数据安全**：定期备份Redis数据，设置合理的过期时间
3. **API成本**：AI总结会消耗API配额，注意控制调用频率
4. **性能优化**：大量消息时可考虑异步处理、批量写入
5. **错误处理**：添加适当的错误捕获，避免单点故障影响Bot运行

---

## 五、参考资料

- [Yunzai-Bot 官方文档](https://yunzai-bot.com/)
- [YunzaiJS 开发文档](https://yunzaijs.github.io/docs/)
- [云崽插件索引](https://github.com/yhArcadia/Yunzai-Bot-plugins-index)
- [auto-plugin 定时任务示例](https://gitee.com/Nwflower/auto-plugin)
