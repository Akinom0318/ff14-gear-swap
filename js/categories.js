// How gear is obtained, grouped by effort. `match` lists upstream source prefixes (Simplified Chinese).
// `on` is whether the category may be used as a substitute by default.
export const TIERS = { easy: '好取得', mid: '要花點時間', hard: '難刷' };

export const CATEGORIES = [
  { id: 'other', name: '其他／不明', tier: 'mid', on: false, match: ['不明', '金碟币', '金币购买', '遗产装备→雇员探险'] },
  { id: 'savage', name: '零式', tier: 'hard', on: false, match: ['零式'] },
  { id: 'ultimate', name: '絕境戰', tier: 'hard', on: false, match: ['绝境战'] },
  { id: 'relic', name: '肝武', tier: 'hard', on: false, match: ['古武', '魂武', '义军武器', '曼德维尔武器', '幻境武器'] },
  { id: 'chaotic', name: '誅滅戰', tier: 'hard', on: false, match: ['诛灭战'] },
  { id: 'field', name: '特殊場景', tier: 'mid', on: false, match: ['优雷卡', '天佑女王', '新月岛', '旧空岛', '斗兽奇弈'] },
  { id: 'extreme', name: '極殲滅戰', tier: 'mid', on: true, match: ['歼殛战', '歼灭战'] },
  { id: 'deep', name: '深層／多變迷宮', tier: 'mid', on: true, match: ['深层迷宫', '特殊迷宫'] },
  { id: 'tomeup', name: '點數強化', tier: 'mid', on: true, match: ['点数强化'] },
  { id: 'craftup', name: '製作裝強化', tier: 'mid', on: true, match: ['制作装强化'] },
  { id: 'tome', name: '點數', tier: 'easy', on: true, match: ['点数'] },
  { id: 'craft', name: '生產製作', tier: 'easy', on: true, match: ['生产制作'] },
  { id: 'alliance', name: '團隊任務', tier: 'easy', on: true, match: ['团队任务'] },
  { id: 'raid', name: '大型任務（普通）', tier: 'easy', on: true, match: ['大型任务'] },
  { id: 'dungeon', name: '迷宮挑戰', tier: 'easy', on: true, match: ['迷宫挑战'] },
  { id: 'journal', name: '天書奇談', tier: 'easy', on: true, match: ['天书奇谈'] },
  { id: 'misc', name: '任務／貨幣兌換', tier: 'easy', on: true,
    match: ['职业任务', '职业校服', '职业校服改良', '同盟徽章', '军票', '成就', '狼印战绩', '危命任务'] },
];
