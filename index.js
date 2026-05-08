/**
 * 群史官 - Yunzai-Bot V3 插件
 * 作者：沐久
 * 功能：静默记录群聊 → 每日/每月/每年自动总结 → 定时发送
 * 
 * 使用方法：
 * 1. 将整个 chat-summary 文件夹复制到 Yunzai-Bot/plugins/ 目录下
 * 2. 编辑 config/application.yaml 填入AI API配置（或使用锅巴插件界面配置）
 * 3. 重启Bot即可生效
 * 
 * 锅巴插件支持：
 * - 配置文件：config/application.yaml
 * - 可在锅巴管理界面中可视化编辑配置项
 */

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
      priority: 9999,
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
          cron: '0 0 0 * * *',
          fnc: 'processDailyChat',
          log: true
        },
        {
          name: '发送每日总结',
          cron: '0 0 9 * * *',
          fnc: 'sendDailySummary',
          log: true
        },
        {
          name: '发送每月总结',
          cron: '0 0 9 1 * *',
          fnc: 'sendMonthlySummary',
          log: true
        },
        {
          name: '发送年终总结',
          cron: '0 0 9 1 1 *',
          fnc: 'sendYearlySummary',
          log: true
        }
      ]
    })

    this.config = this.loadConfig()
  }

  loadConfig() {
    // 优先读取锅巴插件的配置文件（application.yaml）
    // 其次读取传统配置文件（config.yaml）
    let configPath = path.join(__dirname, 'config/application.yaml')
    if (!fs.existsSync(configPath)) {
      configPath = path.join(__dirname, 'config/config.yaml')
    }
    
    try {
      if (fs.existsSync(configPath)) {
        const yaml = require('js-yaml')
        const content = fs.readFileSync(configPath, 'utf8')
        const cfg = yaml.load(content)
        logger.info(`[群史官] 配置文件加载成功: ${configPath}`)
        return cfg
      }
    } catch (e) {
      logger.error(`[群史官] 配置文件加载失败: ${e.message}`)
    }
    
    return {
      enabled: true,
      groups: [],
      excludedGroups: [],
      ai: {
        enabled: true,
        apiUrl: 'https://api.siliconflow.cn/v1/chat/completions',
        apiKey: 'your-api-key',
        model: 'Qwen/Qwen2.5-7B-Instruct',
        maxTokens: 1000,
        temperature: 0.7
      }
    }
  }

  // ==================== 核心：静默记录群消息 ====================

  async accept() {
    if (!this.e.isGroup) return false
    if (this.config.excludedGroups?.includes(this.e.group_id)) return false
    if (this.config.groups?.length > 0 && !this.config.groups.includes(this.e.group_id)) return false
    if (this.e.user_id == this.e.self_id) return false
    
    await this.recordMessage()
    return false
  }

  async recordMessage() {
    const now = new Date()
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const timeKey = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
    
    const msgRecord = {
      time: timeKey,
      userId: this.e.user_id,
      userName: this.e.sender?.nickname || '未知用户',
      message: this.e.msg.substring(0, this.config.record?.maxMsgLength || 500),
      groupId: this.e.group_id,
      groupName: this.e.group_name || '未知群'
    }

    const redisKey = `chatlog:group:${this.e.group_id}:date:${dateKey}`
    
    try {
      let records = await redis.get(redisKey)
      records = records ? JSON.parse(records) : []
      records.push(msgRecord)
      
      const maxRecords = this.config.record?.maxPerGroupPerDay || 10000
      if (records.length > maxRecords) {
        records = records.slice(-maxRecords)
      }
      
      await redis.set(redisKey, JSON.stringify(records), { EX: 86400 })
      
      const groupIndexKey = `chatlog:groups:date:${dateKey}`
      let groupIndex = await redis.get(groupIndexKey)
      groupIndex = groupIndex ? JSON.parse(groupIndex) : []
      if (!groupIndex.includes(this.e.group_id)) {
        groupIndex.push(this.e.group_id)
        await redis.set(groupIndexKey, JSON.stringify(groupIndex), { EX: 86400 * 2 })
      }
      
    } catch (e) {
      logger.error(`[群史官] 记录消息失败: ${e.message}`)
    }
  }

  // ==================== 定时任务 ====================

  async processDailyChat() {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    
    logger.info(`[群史官] 开始整理 ${dateKey} 的聊天记录`)
    
    const groupIndexKey = `chatlog:groups:date:${dateKey}`
    let groupList = await redis.get(groupIndexKey)
    
    if (!groupList) {
      logger.info(`[群史官] ${dateKey} 没有聊天记录`)
      return
    }
    
    groupList = JSON.parse(groupList)
    
    for (const groupId of groupList) {
      await this.prepareDailySummary(groupId, dateKey)
    }
    
    logger.info(`[群史官] ${dateKey} 聊天记录整理完成`)
  }

  async prepareDailySummary(groupId, dateKey) {
    const redisKey = `chatlog:group:${groupId}:date:${dateKey}`
    let records = await redis.get(redisKey)
    
    if (!records) return
    
    records = JSON.parse(records)
    if (records.length < 5) return
    
    let summary
    if (this.config.ai?.enabled) {
      summary = await this.generateSummary(records, 'daily', dateKey)
    } else {
      summary = this.generateSimpleSummary(records, dateKey)
    }
    
    const summaryKey = `summary:daily:${groupId}:${dateKey}`
    await redis.set(summaryKey, JSON.stringify({
      date: dateKey,
      groupId: groupId,
      messageCount: records.length,
      participantCount: new Set(records.map(r => r.userId)).size,
      summary: summary,
      createdAt: new Date().toISOString()
    }), { EX: 86400 * 90 })
    
    logger.info(`[群史官] 群 ${groupId} 的 ${dateKey} 总结已生成`)
  }

  async generateSummary(records, type, dateKey) {
    const aiConfig = this.config.ai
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
          temperature: aiConfig.temperature || 0.7
        })
      })
      
      if (!response.ok) throw new Error(`API请求失败: ${response.status}`)
      
      const data = await response.json()
      return data.choices[0]?.message?.content || '总结生成失败'
      
    } catch (e) {
      logger.error(`[群史官] AI总结失败: ${e.message}`)
      return this.generateSimpleSummary(records, dateKey)
    }
  }

  buildSummaryPrompt(records, type, dateKey) {
    const messageText = records.map(r => `[${r.time}] ${r.userName}: ${r.message}`).join('\n')
    
    let typePrompt = {
      daily: '请总结这一天群聊的主要话题、热门讨论和值得记录的事情。',
      monthly: '请总结这个月群聊的整体情况，包括主要话题、活跃成员、重要事件等。',
      yearly: '请总结这一年来群聊的发展变化，包括话题演变、成员变化、重要里程碑等。'
    }[type] || '请总结群聊内容。'
    
    return `日期：${dateKey}\n消息数量：${records.length}条\n参与人数：${new Set(records.map(r => r.userId)).size}人\n\n以下是群聊记录：\n${messageText}\n\n${typePrompt}\n\n请用简洁有趣的语言总结，大约200-500字。`
  }

  generateSimpleSummary(records, dateKey) {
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
      `• 活跃用户：${topUsers.join('、') || '无'}\n\n` +
      `💬 最近5条消息：\n` +
      records.slice(-5).map(r => `${r.time} ${r.userName}: ${r.message}`).join('\n')
  }

  async sendDailySummary() {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    
    logger.info(`[群史官] 正在发送 ${dateKey} 的每日总结`)
    
    const groupIndexKey = `chatlog:groups:date:${dateKey}`
    let groupList = await redis.get(groupIndexKey)
    if (!groupList) return
    
    groupList = JSON.parse(groupList)
    
    for (const groupId of groupList) {
      const summaryKey = `summary:daily:${groupId}:${dateKey}`
      let summaryData = await redis.get(summaryKey)
      if (!summaryData) continue
      
      summaryData = JSON.parse(summaryData)
      
      const msg = `🌅 早安！昨日(${dateKey})群聊总结来啦~\n\n` +
        `📊 昨日数据：${summaryData.messageCount}条消息，${summaryData.participantCount}人参与\n\n` +
        `📝 总结：\n${summaryData.summary}`
      
      try {
        await Bot.sendGroupMsg(groupId, msg)
        await new Promise(resolve => setTimeout(resolve, 1000))
      } catch (e) {
        logger.error(`[群史官] 发送总结到群 ${groupId} 失败`)
      }
    }
  }

  async sendMonthlySummary() {
    const now = new Date()
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const monthKey = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`
    
    logger.info(`[群史官] 正在发送 ${monthKey} 的月度总结`)
    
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
        if (data) summaryList.push(JSON.parse(data))
      }
    }
    
    if (summaryList.length === 0) return
    
    const byGroup = {}
    summaryList.forEach(s => {
      if (!byGroup[s.groupId]) byGroup[s.groupId] = []
      byGroup[s.groupId].push(s)
    })
    
    for (const [groupId, summaries] of Object.entries(byGroup)) {
      const totalMessages = summaries.reduce((sum, s) => sum + s.messageCount, 0)
      const avgMessages = Math.round(totalMessages / summaries.length)
      
      const msg = `📅 ${monthKey} 月度总结来啦~\n\n` +
        `📊 本月数据：\n` +
        `• 总消息数：${totalMessages}条\n` +
        `• 活跃天数：${summaries.length}天\n` +
        `• 日均消息：${avgMessages}条\n\n` +
        `📝 本月精彩回顾：\n` +
        summaries.slice(0, 5).map((s, i) => `${i + 1}. ${s.date}: ${s.summary.substring(0, 50)}...`).join('\n')
      
      try {
        await Bot.sendGroupMsg(parseInt(groupId), msg)
        await new Promise(resolve => setTimeout(resolve, 1000))
      } catch (e) {
        logger.error(`[群史官] 发送月总结到群 ${groupId} 失败`)
      }
    }
  }

  async sendYearlySummary() {
    const now = new Date()
    const lastYear = now.getFullYear() - 1
    
    logger.info(`[群史官] 正在生成 ${lastYear} 年的年终总结`)
    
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
          if (data) monthlySummaries.push(JSON.parse(data))
        }
      }
    }
    
    if (monthlySummaries.length === 0) return
    
    const byGroup = {}
    monthlySummaries.forEach(s => {
      if (!byGroup[s.groupId]) byGroup[s.groupId] = { messages: 0, days: 0 }
      byGroup[s.groupId].messages += s.messageCount
      byGroup[s.groupId].days++
    })
    
    for (const [groupId, stats] of Object.entries(byGroup)) {
      const msg = `🎉 ${lastYear} 年终总结来啦~\n\n` +
        `📊 年度数据：\n` +
        `• 全年消息：${stats.messages}条\n` +
        `• 活跃天数：${stats.days}天\n` +
        `• 日均消息：${Math.round(stats.messages / stats.days)}条\n\n` +
        `🎊 感谢大家又一年的陪伴！\n` +
        `新的一年也要一起聊天呀~\n\n` +
        `—— 群史官 | 作者：沐久`
      
      try {
        await Bot.sendGroupMsg(parseInt(groupId), msg)
        await new Promise(resolve => setTimeout(resolve, 2000))
      } catch (e) {
        logger.error(`[群史官] 发送年终总结到群 ${groupId} 失败`)
      }
    }
  }

  // ==================== 用户命令 ====================

  async viewTodaySummary() {
    const today = new Date()
    const dateKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    
    const redisKey = `chatlog:group:${this.e.group_id}:date:${dateKey}`
    let records = await redis.get(redisKey)
    
    if (!records) {
      await this.reply('今日还没有聊天记录哦~')
      return true
    }
    
    records = JSON.parse(records)
    const summary = this.generateSimpleSummary(records, dateKey)
    await this.reply(summary)
    return true
  }

  async viewSummary() {
    const match = this.e.msg.match(/^#查看总结\s*(.+)?$/)
    let dateKey
    
    if (match && match[1]) {
      dateKey = this.parseDateInput(match[1])
      if (!dateKey) {
        await this.reply('日期格式不正确，请使用：#查看总结 2024-01-01 或 #查看总结 2024-01')
        return true
      }
    } else {
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      dateKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    }
    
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

  parseDateInput(input) {
    const today = new Date()
    
    if (input === '今天') {
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    }
    
    if (input === '昨天') {
      today.setDate(today.getDate() - 1)
      return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    }
    
    const dateRegex = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/
    const match = input.match(dateRegex)
    return match ? input : null
  }

  async showHelp() {
    const helpMsg = `📖 群史官 使用指南\n` +
      `作者：沐久\n\n` +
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
      `• #总结帮助 - 显示本帮助`
    
    await this.reply(helpMsg)
    return true
  }
}
