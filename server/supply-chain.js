'use strict';
const marketResearch = require('./market-research');
/**
 * 品类—品相图谱数据（现制茶饮供应链）
 *
 * 口径说明：内容来自公开报道与行业研究整理的供给侧资料，不是本店真实报价，
 * 也不产生任何交易。供应商—品牌对应关系只到「主要服务品牌」这一级，
 * 原文标注「待验证」的条目在原位保留标记，不在此处补全或改写。
 */

const FRAMEWORK = {
  intro:
    '现制茶饮供应链的「品类」按功能划分为七大类：茶基底、奶基底、果类原料、口感颗粒、糖与甜味、包材、设备。「品相」描述同一品类下的形态差异、等级差异与流通状态，直接决定供应商分层和门店成本结构。',
  sullivan:
    '沙利文咨询将原材料分为包材、水、糖、水果、茶、口感颗粒、奶七大类。上游原料整体占门店营收 35%—45%，但议价能力偏弱。',
  metrics: [
    { label: '奶制品成本占比', value: '17%—21%' },
    { label: '上游原料占门店营收', value: '35%—45%' },
  ],
};

const CATEGORIES = [
  {
    id: 'tea',
    no: 1,
    name: '茶基底',
    summary: '香气与溯源',
    forms: [
      {
        form: '原叶茶（高品质条索/单丛/拼配）',
        suppliers: ['福建桔品茶叶', '帮利茶叶'],
        brands: ['霸王茶姬'],
        role: '高端原叶鲜奶茶的香气与溯源核心',
      },
      {
        form: 'CTC红茶/浓强型拼配',
        suppliers: ['产地定向采购+品牌自拼'],
        brands: ['蜜雪冰城、古茗等（待验证具体供应商）'],
        role: '奶茶基底，追求浓度与成本',
        pending: true,
      },
      {
        form: '产地直采/自有基地',
        suppliers: ['蜜雪冰城20余个标准化种植基地', '古茗产地直采'],
        brands: ['蜜雪冰城', '古茗'],
        role: '头部品牌锁定优质茶源的主要方式',
      },
      {
        form: '茶叶拼配/HPP加工',
        suppliers: ['古茗4大工厂（含茶叶拼配）'],
        brands: ['古茗'],
        role: '中游加工环节的品相稳定化',
      },
    ],
    insight: '茶叶供给呈产区集中特征，头部品牌通过自建基地与定向采购锁定优质茶源，大宗茶过剩与高品质原叶不足并存。',
  },
  {
    id: 'milk',
    no: 2,
    name: '奶基底',
    summary: '口感与冷链',
    forms: [
      {
        form: '鲜牛乳/纯牛奶',
        suppliers: ['味全', '三元', '伊利', '蒙牛', '新乳业', '光明', '认养一头牛（古茗合作）'],
        brands: ['霸王茶姬（味全/三元）', '古茗（认养一头牛溯源）', '高端茶饮通用'],
        role: '高端线标配，成本最高，冷链要求最严',
      },
      {
        form: '植脂末/粉末油脂',
        suppliers: ['佳禾食品（605300.SH，年产能15万吨）'],
        brands: ['蜜雪冰城核心原料供应商之一'],
        role: '平价线奶味来源，成本最低',
      },
      {
        form: '基底乳/厚乳/冰勃朗',
        suppliers: ['品牌定制或第三方代工（如冰博朗）'],
        brands: ['霸王茶姬使用冰博朗基底乳'],
        role: '中端线平衡口感与成本',
      },
      {
        form: '淡奶油/炼乳/椰乳',
        suppliers: ['味全', '安佳', '中粮等', '厚椰乳为独立细分品类'],
        brands: ['多品牌通用'],
        role: '芝士奶盖、生椰产品的功能乳品',
      },
    ],
    formNote: {
      label: '品相分层',
      text: '鲜奶（真乳、短保）→ 基底乳（含乳饮料，乳成分占比因产品而异）→ 植脂末（粉末油脂，执行 GB/T 29602）。门店菜单是否标注「鲜奶/牛乳」，直接对应这一品相分层。',
    },
  },
  {
    id: 'fruit',
    no: 3,
    name: '果类原料',
    summary: '季节波动与损耗',
    forms: [
      {
        form: 'NFC/冷冻果汁/果浆',
        suppliers: ['田野股份（832023.BJ，原料果汁+速冻果蔬）', '鲜活饮品（果酱、果粒、冷冻果汁基底）'],
        brands: ['田野：奈雪、沪上阿姨、蜜雪冰城、古茗', '鲜活：蜜雪冰城'],
        role: '水果风味的稳定基底，摆脱鲜果季节波动',
      },
      {
        form: 'HPP果汁浓浆',
        suppliers: ['唯可鲜（HPP超高压冷杀菌，冲击北交所）'],
        brands: ['蜜雪冰城', '瑞幸', '沪上阿姨'],
        role: '更高品相：保留原汁风味，成本更高',
      },
      {
        form: '果酱/果粒',
        suppliers: ['鲜活饮品', '德馨食品（风味糖浆+饮品浓浆+小料）'],
        brands: ['蜜雪冰城', '古茗', '瑞幸', '星巴克', '奈雪'],
        role: '果肉感与加价小料的交叉品类',
      },
      {
        form: '鲜果（产地直采/冷链鲜果）',
        suppliers: ['品牌自采+区域供应商', '古茗4300亩香水柠檬基地，85%产地直采'],
        brands: ['古茗', '奈雪（「水果猎人」产地切换）'],
        role: '品相最高、损耗最大，鲜果茶品牌的差异化壁垒',
      },
    ],
    insight:
      '果汁浓浆是受价格战冲击最明显的细分赛道，田野股份2026上半年净利润暴跌 94.16%，毛利率降至 15.93%。鲜果与果汁/果酱不是替代关系，而是品相互补：鲜果给「新鲜感」，果浆给「稳定性」，果酱给「果肉感」。',
  },
  {
    id: 'topping',
    no: 4,
    name: '口感颗粒',
    summary: '出成率与效期',
    forms: [
      {
        form: '珍珠/粉圆',
        suppliers: ['专业淀粉制品厂（具体头部供应商待验证）'],
        brands: ['全行业基础款'],
        role: '成本最低、周转最快的基础小料',
        pending: true,
      },
      {
        form: '椰果/晶球/爆爆珠',
        suppliers: ['鲜活饮品（口感颗粒类为四大产品线之一）'],
        brands: ['蜜雪冰城', '古茗'],
        role: '口感层次与加价空间',
      },
      {
        form: '果酱类小料',
        suppliers: ['鲜活饮品', '德馨食品'],
        brands: ['蜜雪冰城等'],
        role: '与果类原料品类交叉',
      },
    ],
    formNote: {
      label: '品相逻辑',
      text: '即食型（椰果、晶球、爆爆珠）看开封后冷藏效期；蒸煮型（珍珠、芋圆）看「干→湿」出成率与煮后使用窗口（珍珠 4—6 h、芋圆 6 h）。',
    },
  },
  {
    id: 'sweet',
    no: 5,
    name: '糖与甜味',
    summary: '甜度标准化',
    forms: [
      {
        form: '风味糖浆/饮品浓浆',
        suppliers: ['德馨食品（风味糖浆、饮品浓浆、小料）'],
        brands: ['瑞幸', '星巴克', '蜜雪冰城', '奈雪'],
        role: '调味与甜度标准化的核心',
      },
      {
        form: '果糖/基础糖浆',
        suppliers: ['中粮糖业等大宗供应商 + 品牌定制'],
        brands: ['全行业通用'],
        role: '大宗品相，价格透明',
      },
      {
        form: '糖浆自产/定制',
        suppliers: ['蜜雪冰城核心食材100%自产覆盖糖浆环节（待验证具体品类）'],
        brands: ['蜜雪冰城'],
        role: '头部品牌纵向整合的延伸',
        pending: true,
      },
    ],
  },
  {
    id: 'pack',
    no: 6,
    name: '包材',
    summary: '低单价高周转',
    forms: [
      {
        form: '纸袋/纸包装',
        suppliers: ['南王科技（2023年创业板上市）'],
        brands: ['茶饮连锁通用'],
        role: '品牌露出与外卖体验',
      },
      {
        form: '塑料杯/吸管/包材',
        suppliers: ['恒鑫生活、富岭股份（均已上市/闯关IPO）'],
        brands: ['多品牌'],
        role: '食品级PP/PET，口径与耐温决定SKU适配',
      },
      {
        form: '封口膜/杯盖',
        suppliers: ['区域包材商为主'],
        brands: ['全行业'],
        role: '封口强度影响漏杯率',
      },
    ],
    insight:
      '包材是「低单价、高周转、强定制」品类，头部供应商已批量登陆资本市场，但2026年供应商「躺赚」时代终结，利润被下游价格战向上传导挤压。',
  },
  {
    id: 'equip',
    no: 7,
    name: '设备',
    summary: '隐性物料',
    forms: [
      { form: '冰淇淋机/制冰机', suppliers: ['东贝集团（供应占比超50%）'], brands: ['蜜雪冰城全部门店'], role: null },
      { form: '制茶机/果糖机/封口机', suppliers: ['专业设备商'], brands: ['全行业'], role: null },
    ],
  },
];

const BRAND_MODES = [
  {
    brand: '蜜雪冰城',
    mode: '全链自控型',
    depth: '核心饮品食材100%自产，5大生产基地、70余条智能生产线；设备由东贝供应',
    strategy: '以植脂末+果酱/浓浆的平价品相通吃下沉市场',
    data: '2024年营收248.29亿元，净利率17.87%',
  },
  {
    brand: '古茗',
    mode: '敏捷仓配型',
    depth: '不追求全链自产，控制产地直采+4大工厂加工+冷链仓配；85%产地直采，98%门店「两日一配」',
    strategy: '以鲜果+鲜奶的中高端品相建立「鲜果茶专家」认知',
    data: '76%门店在仓库150 km圈内；配送成本控制在GMV的1%以内',
  },
  {
    brand: '茶百道',
    mode: '仓配效率型',
    depth: '26座仓配中心，「干线+城市+快递」三级配送；水果统配率80%',
    strategy: '中端品相，平衡鲜度与成本',
    data: '93.8%门店次日达，95%门店每周配送≥2次',
  },
  {
    brand: '霸王茶姬',
    mode: '核心聚焦型',
    depth: '不追求全链覆盖，死磕核心原料品质；原料基本采购自第三方',
    strategy: '极简SKU+高品质原叶鲜奶茶品相，茶叶来自桔品/帮利，鲜奶来自味全/三元',
    data: 'SKU仅24款，伯牙绝弦累计6亿杯，占总销售额约35%',
  },
  {
    brand: '奈雪的茶',
    mode: '直营重资产型',
    depth: '自营门店自负盈亏，供应链成本天然较高；鲜果「水果猎人」产地切换',
    strategy: '高端鲜果+鲜奶品相，鲜果茶开创者',
    data: '2024年营收49.21亿元，归母净亏损9.17亿元',
  },
  {
    brand: '沪上阿姨',
    mode: '探索优化型',
    depth: '「13+7+14」仓储物流网络，效率仍有优化空间',
    strategy: '中端性价比品相，7—22元价格带',
    data: '2025上半年净利率11.2%，低于行业平均',
  },
];

const MODE_NOTE =
  '蜜雪冰城控制的是品类自产深度，古茗/茶百道控制的是仓配时效，霸王茶姬控制的是核心原料品相，奈雪承担的是直营全链成本。四者不是「谁更先进」，而是对应不同的品类—品相组合与价格带。';

const SKUS = [
  {
    brand: '蜜雪冰城',
    sku: '冰鲜柠檬水',
    category: '果茶',
    forms: '柠檬（鲜果/浓浆）+果糖+水；无奶基底',
    cost: '原料成本极低，水与糖占比高，包装与损耗为主要变动项；售价2—8元区间',
  },
  {
    brand: '蜜雪冰城',
    sku: '珍珠奶茶',
    category: '奶茶',
    forms: '植脂末（佳禾）+CTC红茶/茶粉+珍珠+糖浆',
    cost: '植脂末与珍珠为成本大头，奶基底品相决定毛利下限；待验证具体单杯克重与采购价',
    pending: true,
  },
  {
    brand: '霸王茶姬',
    sku: '伯牙绝弦',
    category: '原叶鲜奶茶',
    forms: '原叶茶（桔品/帮利）+鲜奶（味全/三元）/冰勃朗基底乳',
    cost: '茶叶与鲜奶成本占比高，但SKU极简降低损耗与操作成本；累计6亿杯，规模摊薄单位成本',
  },
  {
    brand: '古茗',
    sku: '超A芝士葡萄',
    category: '鲜果茶',
    forms: '鲜葡萄（产地直采/冷链）+芝士奶盖（奶油/奶酪）+茶底',
    cost: '鲜果损耗是最大成本变量；冷链与「两日一配」保障品相，但物流成本计入毛利',
  },
  {
    brand: '古茗',
    sku: '杨枝甘露',
    category: '鲜果茶',
    forms: '芒果（鲜果/果浆）+西柚+椰乳/奶基底+西米',
    cost: '多品类交叉，鲜果与乳品双短保，报损风险高于纯奶茶',
  },
  {
    brand: '茶百道',
    sku: '杨枝甘露',
    category: '鲜果茶',
    forms: '芒果+西柚+椰乳+小料',
    cost: '水果统配率80%降低门店处理损耗，成本结构偏「总部集采+门店轻加工」',
  },
  {
    brand: '奈雪的茶',
    sku: '霸气芝士草莓',
    category: '鲜果茶',
    forms: '鲜草莓（产地切换）+芝士奶盖+茶底',
    cost: '鲜果品相最高，冷链与产地切换推高原料成本；直营模式下租金/人力另计，原料成本只是总成本的一部分',
  },
];

const COST_FRAME =
  '行业口径：上游原料占门店营收 35%—45%；奶制品占原料成本 17%—21%。单杯成本拆解需以品牌实际BOM为准，公开精确数字待验证，不做编造。';

const INVENTORY = [
  {
    category: '鲜果',
    form: '产地直采/冷链鲜果',
    shelf: '葡萄等鲜果门店效期可短至 4 小时；草莓/芒果需 48 h 内完成分拣预冷运输',
    loss: '15%—20%（行业鲜果类）',
    points: '日清+效期标签；先进先出（FIFO）；系统按BOM自动扣减',
  },
  {
    category: '乳制品',
    form: '鲜奶/奶油',
    shelf: '鲜奶到店仅剩 3 天效期；全程 2—6℃，断链超 2 h 风险骤升',
    loss: '8%—12%（乳制品）',
    points: '批次不混放；效期剩余30%黄色预警；区域连锁案例鲜奶报废率从6%降至3.2%',
  },
  {
    category: '茶叶（开封后）',
    form: '原叶茶/茶底',
    shelf: '开封后需 7 天内用完，否则香气流失',
    loss: '干货类允许损耗约0.5%',
    points: '密封避光；茶汤常温2—4 h、保温4—6 h（行业实践值）',
  },
  {
    category: '口感颗粒（煮后）',
    form: '珍珠/芋圆',
    shelf: '珍珠煮后 4—6 h，芋圆 6 h 报废',
    loss: '冻品小料允许损耗≤1%',
    points: '按预估用量分批煮制，过时强制废弃',
  },
  {
    category: '果酱/糖浆（开封后）',
    form: '即食/浓浆',
    shelf: '开封后冷藏，行业实践 5—7 天（即食小料）/ 1 个月（糖浆/果酱）',
    loss: '橙/红色效期标签管理',
    points: '标注开封日期+废弃日期+原始到期日',
  },
];

const LOSS_LEVELS = [
  { who: '行业原料损耗', value: '5%—8%', note: '整体水位，品类间差距极大' },
  { who: '鲜果', value: '15%—20%', note: '报损风险最高的品类之一' },
  { who: '乳制品', value: '8%—12%', note: '短保 + 冷链敏感' },
  { who: '喜茶', value: '约 10%', note: '现剥水果、现熬小料的产品结构所致' },
  {
    who: '霸王茶姬门店报损率',
    value: '约 10%',
    note: '「干湿分离」仓储，生鲜原料库存周转≤48小时；该数据来自二手分析，待品牌官方口径验证',
    pending: true,
  },
];

const SHORT_SHELF_NOTE =
  '鲜奶与鲜果的库存管理不是「存多少」的问题，而是「存多久」的问题。古茗的解法是用冷链网络把鲜果和乳品的在途与在店时间压到极限：98%门店两日一配、76%门店在仓库150 km圈内，配送成本压在GMV的1%以内。区域连锁的数字化改造案例显示，按批次录效期、拣货按「先到期先出」排顺序、系统按近7天分时销量叠加天气给出建议要货量，可将鲜奶报废率从6%降至3.2%。品相越短保，库存管理的价值杠杆越大——鲜果和乳制品是茶饮供应链中报损风险最高、也最考验品牌仓配能力的品类。';

const DATA_NOTE =
  '供应商—品牌对应关系主要来自公开报道与行业研究，部分精确供应关系（如古茗具体鲜奶SKU供应商、蜜雪冰城糖浆自产品类明细）标注「待验证」或「行业实践值」，不构成确定性结论。成本结构为品类级估算框架，单杯精确BOM需以品牌实际采购与配方为准。本页为供给侧资料，不参与本店报价与下单。';

function uniqueSuppliers() {
  const names = new Set();
  for (const c of CATEGORIES) {
    for (const f of c.forms) {
      for (const s of f.suppliers) names.add(s);
    }
  }
  return names.size;
}

function build() {
  return {
    framework: FRAMEWORK,
    categories: CATEGORIES,
    brandModes: BRAND_MODES,
    modeNote: MODE_NOTE,
    skus: SKUS,
    costFrame: COST_FRAME,
    inventory: INVENTORY,
    lossLevels: LOSS_LEVELS,
    shortShelfNote: SHORT_SHELF_NOTE,
    dataNote: DATA_NOTE,
    marketResearch: marketResearch.build(),
    stats: {
      categories: CATEGORIES.length,
      forms: CATEGORIES.reduce((n, c) => n + c.forms.length, 0),
      suppliers: uniqueSuppliers(),
      brands: BRAND_MODES.length,
      skus: SKUS.length,
      inventory: INVENTORY.length,
      marketResearch: marketResearch.ROWS.length,
    },
  };
}

module.exports = {
  FRAMEWORK,
  CATEGORIES,
  BRAND_MODES,
  MODE_NOTE,
  SKUS,
  COST_FRAME,
  INVENTORY,
  LOSS_LEVELS,
  SHORT_SHELF_NOTE,
  DATA_NOTE,
  build,
};
