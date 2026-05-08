/**
 * 群史官 - 锅巴插件支持文件
 * 作者：沐久
 * 用于让锅巴插件识别本插件并提供配置管理界面
 * 
 * 此文件定义插件的基本信息和配置项元数据
 */

export default function support(e) {
  return {
    // 插件名称（必须与主文件中的 name 一致）
    pluginName: '群史官',
    
    // 插件唯一标识符
    pluginId: 'chat-summary',
    
    // 配置分类（用于锅巴界面分组显示）
    category: '功能插件',
    
    // 配置项定义（用于锅巴界面生成配置表单）
    configDefine: {
      enabled: {
        type: 'boolean',
        default: true,
        name: '启用插件',
        desc: '是否启用群聊总结功能'
      },
      groups: {
        type: 'array',
        default: [],
        name: '记录群列表',
        desc: '留空则记录所有群，支持指定群ID'
      },
      excludedGroups: {
        type: 'array',
        default: [],
        name: '排除群列表',
        desc: '这些群的消息不会被记录'
      },
      'record.maxMsgLength': {
        type: 'number',
        default: 500,
        name: '消息最大长度',
        desc: '超过此长度截断'
      },
      'ai.enabled': {
        type: 'boolean',
        default: true,
        name: '启用AI总结',
        desc: '使用AI生成智能总结，否则使用简单统计'
      },
      'ai.apiUrl': {
        type: 'string',
        default: 'https://api.siliconflow.cn/v1/chat/completions',
        name: 'AI API地址',
        desc: 'AI总结接口地址'
      },
      'ai.apiKey': {
        type: 'password',
        default: '',
        name: 'AI API密钥',
        desc: 'API密钥（保密显示）'
      },
      'ai.model': {
        type: 'string',
        default: 'Qwen/Qwen2.5-7B-Instruct',
        name: 'AI模型',
        desc: '使用的AI模型名称'
      },
      'schedule.dailyEnabled': {
        type: 'boolean',
        default: true,
        name: '每日总结',
        desc: '是否启用每日自动总结'
      },
      'schedule.monthlyEnabled': {
        type: 'boolean',
        default: true,
        name: '每月总结',
        desc: '是否启用每月自动总结'
      },
      'schedule.yearlyEnabled': {
        type: 'boolean',
        default: true,
        name: '年终总结',
        desc: '是否启用年终自动总结'
      }
    }
  }
}
