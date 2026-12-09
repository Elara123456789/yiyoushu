'use strict';
/**
 * 演示商品库
 * 真实环境应替换为供应商开放平台（如 1688 / 阿里巴巴）的搜索接口，
 * 商品字段需从接口实际返回映射，不可沿用此处演示数据。
 */

const reportService = require('./report-service');
const SUPPLIERS = {
  sup_hf: {
    id: 'sup_hf',
    name: '义乌恒丰包装',
    city: '浙江·金华',
    rating: 4.8,
    deals: 36,
    tags: ['老供应商', '48h 发货'],
  },
  sup_sf: {
    id: 'sup_sf',
    name: '东莞顺发塑业',
    city: '广东·东莞',
    rating: 4.7,
    deals: 12,
    tags: ['24h 发货', '满额包邮'],
  },
  sup_xd: {
    id: 'sup_xd',
    name: '台州鑫达包装',
    city: '浙江·台州',
    rating: 4.5,
    deals: 5,
    tags: ['加厚款'],
  },
  // ---------- 原料 / 设备 / 耗材（v1.1 供应商多样化） ----------
  sup_yl: {
    id: 'sup_yl',
    name: '广州粤岭食品原料',
    city: '广东·广州',
    rating: 4.9,
    deals: 58,
    tags: ['食品原料', '48h 发货', '支持样品'],
  },
  sup_mx: {
    id: 'sup_mx',
    name: '厦门明香茶业',
    city: '福建·厦门',
    rating: 4.8,
    deals: 41,
    tags: ['茶基底', '产地直供'],
  },
  sup_hx: {
    id: 'sup_hx',
    name: '杭州华鲜冷链',
    city: '浙江·杭州',
    rating: 4.7,
    deals: 27,
    tags: ['奶基底', '冷链配送'],
  },
  sup_jd: {
    id: 'sup_jd',
    name: '苏州精达机械',
    city: '江苏·苏州',
    rating: 4.6,
    deals: 19,
    tags: ['封口设备', '一年质保'],
  },
  sup_xg: {
    id: 'sup_xg',
    name: '义乌星冠包装',
    city: '浙江·金华',
    rating: 4.7,
    deals: 33,
    tags: ['吸管耗材', '满额包邮'],
  },
  sup_ft: {
    id: 'sup_ft',
    name: '佛山富泰纸品',
    city: '广东·佛山',
    rating: 4.5,
    deals: 22,
    tags: ['纸袋纸品', '可定制印刷'],
  },
  sup_hl: {
    id: "sup_hl",
    name: "温州华联杯业",
    city: "浙江·温州",
    rating: 4.8,
    deals: 47,
    tags: ["杯具", "杯身印刷", "48h 发货"],
  },
  sup_js: {
    id: "sup_js",
    name: "宁波佳塑包装",
    city: "浙江·宁波",
    rating: 4.6,
    deals: 25,
    tags: ["包材辅料", "封口膜", "铝箔盒"],
  },
  sup_hr: {
    id: "sup_hr",
    name: "苏州恒瑞杯套",
    city: "江苏·苏州",
    rating: 4.5,
    deals: 14,
    tags: ["杯套", "可印 LOGO"],
  },
  sup_jh: {
    id: "sup_jh",
    name: "佳禾食品",
    city: "江苏·苏州",
    rating: 4.9,
    deals: 86,
    tags: ["植脂末", "上市公司", "可提供检测报告"],
  },
  sup_dx: {
    id: "sup_dx",
    name: "德馨食品",
    city: "上海",
    rating: 4.8,
    deals: 64,
    tags: ["糖浆", "果葡糖浆", "茶饮连锁常用"],
  },
  sup_fn: {
    id: "sup_fn",
    name: "菲诺食品",
    city: "浙江·嘉兴",
    rating: 4.9,
    deals: 73,
    tags: ["厚椰乳", "生椰乳", "椰基主流"],
  },
  sup_wq: {
    id: "sup_wq",
    name: "味全冷藏",
    city: "上海",
    rating: 4.9,
    deals: 91,
    tags: ["鲜奶", "稀奶油", "冷链直配"],
  },
  sup_xh: {
    id: "sup_xh",
    name: "鲜活果汁",
    city: "上海",
    rating: 4.7,
    deals: 38,
    tags: ["果酱", "浓缩果汁"],
  },
  sup_xz: {
    id: "sup_xz",
    name: "广州旭众机械",
    city: "广东·广州",
    rating: 4.7,
    deals: 31,
    tags: ["制冰机", "果糖机", "全国联保"],
  },
  sup_cy: {
    id: "sup_cy",
    name: "上海诚宇机械",
    city: "上海",
    rating: 4.6,
    deals: 23,
    tags: ["果糖机", "封口机配件"],
  },
  sup_jl: {
    id: "sup_jl",
    name: "南京金陵设备",
    city: "江苏·南京",
    rating: 4.6,
    deals: 17,
    tags: ["冰淇淋机", "制冰机"],
  },
  sup_yw: {
    id: "sup_yw",
    name: "义乌小商品城",
    city: "浙江·金华",
    rating: 4.6,
    deals: 55,
    tags: ["工服", "围裙", "混批"],
  },
  sup_hc: {
    id: "sup_hc",
    name: "山东恒昌手套",
    city: "山东·青岛",
    rating: 4.7,
    deals: 44,
    tags: ["丁腈手套", "食品级"],
  },
};

/**
 * 计价说明
 * - price_per_unit：折算到 base_unit 的单价（元）
 * - units_per_pack：一箱/一提含多少个 base_unit
 * - sell_by_pack：是否必须整箱起售（true 时数量必须向上取整到整箱）
 * - moq：最小起订量，单位同 base_unit
 * - freight：{ type:'flat'|'free', amount, free_over } 满 free_over 元免运费
 */
const PRODUCTS = [
  // ---------- 打包盒 ----------
  {
    id: 'sku_b1000_hf',
    category: '打包盒',
    name: '1000ml 一次性打包盒 · 带盖',
    spec: { volume_ml: 1000, lid: true, material: 'PP 食品级', extra: '圆形' },
    supplier_id: 'sup_hf',
    base_unit: '个',
    price_per_unit: 0.19,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 8000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 供应商直供报价',
  },
  {
    id: 'sku_b1000_sf',
    category: '打包盒',
    name: '1000ml 打包盒（整箱装）· 带盖',
    spec: { volume_ml: 1000, lid: true, material: 'PP 食品级', extra: '方形' },
    supplier_id: 'sup_sf',
    base_unit: '个',
    price_per_unit: 0.184,
    units_per_pack: 500,
    sell_by_pack: true,
    moq: 500,
    stock: 30000,
    lead_time_hours: 24,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 整箱批发价',
  },
  {
    id: 'sku_b1000_xd',
    category: '打包盒',
    name: '1000ml 加厚打包盒 · 带盖',
    spec: { volume_ml: 1000, lid: true, material: 'PP 加厚', extra: '圆形' },
    supplier_id: 'sup_xd',
    base_unit: '个',
    price_per_unit: 0.175,
    units_per_pack: 1000,
    sell_by_pack: false,
    moq: 2000,
    stock: 0,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 20, free_over: 1500 },
    source: '演示商品库 · 供应商直供报价',
  },
  {
    id: 'sku_b750_hf',
    category: '打包盒',
    name: '750ml 一次性打包盒 · 带盖',
    spec: { volume_ml: 750, lid: true, material: 'PP 食品级', extra: '圆形' },
    supplier_id: 'sup_hf',
    base_unit: '个',
    price_per_unit: 0.155,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 6000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 供应商直供报价',
  },
  {
    id: 'sku_b500_sf',
    category: '打包盒',
    name: '500ml 酱料盒 · 带盖',
    spec: { volume_ml: 500, lid: true, material: 'PP 食品级', extra: '圆形' },
    supplier_id: 'sup_sf',
    base_unit: '个',
    price_per_unit: 0.11,
    units_per_pack: 1000,
    sell_by_pack: true,
    moq: 1000,
    stock: 20000,
    lead_time_hours: 24,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 整箱批发价',
  },

  // ---------- 一次性手套 ----------
  {
    id: 'sku_g100_hf',
    category: '一次性手套',
    name: '一次性 PE 手套 · 100 只/包',
    spec: { count_per_pack: 100, material: 'PE', extra: '加厚' },
    supplier_id: 'sup_hf',
    base_unit: '包',
    price_per_unit: 3.2,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 10,
    stock: 900,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 供应商直供报价',
  },
  {
    id: 'sku_g100_sf',
    category: '一次性手套',
    name: '一次性丁腈手套 · 100 只/包',
    spec: { count_per_pack: 100, material: '丁腈', extra: '无粉' },
    supplier_id: 'sup_sf',
    base_unit: '包',
    price_per_unit: 9.8,
    units_per_pack: 10,
    sell_by_pack: false,
    moq: 5,
    stock: 320,
    lead_time_hours: 24,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 整箱批发价',
  },

  // ---------- 餐巾纸 ----------
  {
    id: 'sku_t200_hf',
    category: '餐巾纸',
    name: '餐巾纸 · 200 抽/包',
    spec: { count_per_pack: 200, extra: '2 层' },
    supplier_id: 'sup_hf',
    base_unit: '包',
    price_per_unit: 1.9,
    units_per_pack: 30,
    sell_by_pack: false,
    moq: 20,
    stock: 1500,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 供应商直供报价',
  },
  {
    id: 'sku_t300_xd',
    category: '餐巾纸',
    name: '餐巾纸 · 300 抽/包',
    spec: { count_per_pack: 300, extra: '3 层加厚' },
    supplier_id: 'sup_xd',
    base_unit: '包',
    price_per_unit: 2.4,
    units_per_pack: 24,
    sell_by_pack: false,
    moq: 24,
    stock: 800,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 20, free_over: 1500 },
    source: '演示商品库 · 供应商直供报价',
  },
  // ---------- 原料（v1.1 新增品类，价格取自 2026-12-06 平台调研） ----------
  {
    id: 'sku_sy_yl',
    category: '原料',
    name: '德馨 竹蔗冰糖浆 · 1.26kg/瓶',
    spec: { extra: '1.26kg/瓶' },
    supplier_id: 'sup_yl',
    base_unit: '瓶',
    price_per_unit: 22.01,
    units_per_pack: 6,
    sell_by_pack: false,
    moq: 12,
    stock: 480,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 1688 平台调研参考价',
  },
  {
    id: 'sku_zz_yl',
    category: '原料',
    name: '天源 黑糖珍珠粉圆 · 900g/袋',
    spec: { extra: '900g/袋' },
    supplier_id: 'sup_yl',
    base_unit: '袋',
    price_per_unit: 8.25,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 20,
    stock: 1200,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 1688 平台调研参考价',
  },
  {
    id: 'sku_cy_mx',
    category: '原料',
    name: '锡兰红碎茶 · 500g/袋',
    spec: { extra: '500g/袋' },
    supplier_id: 'sup_mx',
    base_unit: '袋',
    price_per_unit: 12.5,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 10,
    stock: 600,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 18, free_over: 800 },
    source: '演示商品库 · 世界工厂网调研参考价',
  },
  {
    id: 'sku_yr_hx',
    category: '原料',
    name: '菲诺 厚椰乳 · 1L/盒',
    spec: { extra: '1L/盒' },
    supplier_id: 'sup_hx',
    base_unit: '盒',
    price_per_unit: 10.08,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 360,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 1688 平台调研参考价',
  },

  // ---------- 设备 ----------
  {
    id: 'sku_fkj_jd',
    category: '设备',
    name: '商用封杯机 · 110/220V',
    spec: { extra: '商用 110/220V' },
    supplier_id: 'sup_jd',
    base_unit: '台',
    price_per_unit: 1150,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 36,
    lead_time_hours: 120,
    freight: { type: 'flat', amount: 0, free_over: 0 },
    source: '演示商品库 · 1688 平台调研参考价',
  },

  // ---------- 耗材 ----------
  {
    id: 'sku_xg_xg',
    category: '耗材',
    name: 'PLA 可降解吸管 · 100 支/包',
    spec: { extra: '0.6×25cm · 100 支/包' },
    supplier_id: 'sup_xg',
    base_unit: '包',
    price_per_unit: 8.1,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 5,
    stock: 860,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 10, free_over: 300 },
    source: '演示商品库 · 义乌购调研参考价',
  },
  {
    id: 'sku_bt_ft',
    category: '耗材',
    name: '牛皮纸手提袋 · 25×11×32cm',
    spec: { extra: '25×11×32cm' },
    supplier_id: 'sup_ft',
    base_unit: '个',
    price_per_unit: 0.544,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 100,
    stock: 12000,
    lead_time_hours: 96,
    freight: { type: 'flat', amount: 12, free_over: 500 },
    source: '演示商品库 · 1688 平台调研参考价',
  },
  {
    id: "sku_bcup500_hl",
    category: "杯具",
    name: "500ml PET 冷饮杯",
    spec: { extra: "0.45/个" },
    supplier_id: "sup_hl",
    base_unit: "个",
    price_per_unit: 0.45,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 12000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: "sku_bcup700_hl",
    category: "杯具",
    name: "700ml 注塑热饮杯",
    spec: { extra: "0.62/个" },
    supplier_id: "sup_hl",
    base_unit: "个",
    price_per_unit: 0.62,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 9000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: "sku_blid90_hl",
    category: "杯具",
    name: "90 口径杯盖",
    spec: { extra: "0.08/个" },
    supplier_id: "sup_hl",
    base_unit: "个",
    price_per_unit: 0.08,
    units_per_pack: 1000,
    sell_by_pack: false,
    moq: 1000,
    stock: 30000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 10, free_over: 500 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: "sku_blid95_hl",
    category: "杯具",
    name: "95 口径杯盖",
    spec: { extra: "0.09/个" },
    supplier_id: "sup_hl",
    base_unit: "个",
    price_per_unit: 0.09,
    units_per_pack: 1000,
    sell_by_pack: false,
    moq: 1000,
    stock: 26000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 10, free_over: 500 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: "sku_pcup_hl",
    category: "杯具",
    name: "8oz 纸杯 · 带盖",
    spec: { extra: "0.28/个" },
    supplier_id: "sup_hl",
    base_unit: "个",
    price_per_unit: 0.28,
    units_per_pack: 1000,
    sell_by_pack: false,
    moq: 1000,
    stock: 15000,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: "sku_bfilm_js",
    category: "包材辅料",
    name: "奶茶封口膜 90/95 口径",
    spec: { extra: "37.5/卷" },
    supplier_id: "sup_js",
    base_unit: "卷",
    price_per_unit: 37.5,
    units_per_pack: 4,
    sell_by_pack: false,
    moq: 4,
    stock: 600,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 浙江·宁波 供应商直供报价',
  },
  {
    id: "sku_bal_js",
    category: "包材辅料",
    name: "铝箔外卖盒 750ml",
    spec: { extra: "0.68/个" },
    supplier_id: "sup_js",
    base_unit: "个",
    price_per_unit: 0.68,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 8000,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 浙江·宁波 供应商直供报价',
  },
  {
    id: "sku_bsleeve_hr",
    category: "包材辅料",
    name: "隔热杯套 · 可印 LOGO",
    spec: { extra: "0.12/个" },
    supplier_id: "sup_hr",
    base_unit: "个",
    price_per_unit: 0.12,
    units_per_pack: 1000,
    sell_by_pack: false,
    moq: 1000,
    stock: 40000,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 10, free_over: 300 },
    source: '演示商品库 · 江苏·苏州 供应商直供报价',
  },
  {
    id: "sku_zhi_jh",
    category: "原料",
    name: "植脂末 25kg/袋",
    spec: { extra: "285/袋" },
    supplier_id: "sup_jh",
    base_unit: "袋",
    price_per_unit: 285,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 120,
    lead_time_hours: 72,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 江苏·苏州 供应商直供报价',
  },
  {
    id: "sku_fru_dx",
    category: "原料",
    name: "果葡糖浆 F60 · 1.26kg",
    spec: { extra: "13.5/瓶" },
    supplier_id: "sup_dx",
    base_unit: "瓶",
    price_per_unit: 13.5,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 1800,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_syr_dx",
    category: "原料",
    name: "焦糖风味糖浆 · 1.26kg",
    spec: { extra: "24/瓶" },
    supplier_id: "sup_dx",
    base_unit: "瓶",
    price_per_unit: 24,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 900,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_yr_fn",
    category: "原料",
    name: "生椰乳 · 1L",
    spec: { extra: "11.5/盒" },
    supplier_id: "sup_fn",
    base_unit: "盒",
    price_per_unit: 11.5,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 1500,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 浙江·嘉兴 供应商直供报价',
  },
  {
    id: "sku_milk_wq",
    category: "原料",
    name: "鲜牛奶 · 1L",
    spec: { extra: "12.8/盒" },
    supplier_id: "sup_wq",
    base_unit: "盒",
    price_per_unit: 12.8,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 960,
    lead_time_hours: 24,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_cream_wq",
    category: "原料",
    name: "稀奶油 · 1L",
    spec: { extra: "40.99/盒" },
    supplier_id: "sup_wq",
    base_unit: "盒",
    price_per_unit: 40.99,
    units_per_pack: 6,
    sell_by_pack: false,
    moq: 6,
    stock: 300,
    lead_time_hours: 24,
    freight: { type: 'flat', amount: 20, free_over: 800 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_jam_xh",
    category: "原料",
    name: "芒果果肉果酱 · 1kg",
    spec: { extra: "25.65/瓶" },
    supplier_id: "sup_xh",
    base_unit: "瓶",
    price_per_unit: 25.65,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 720,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 18, free_over: 800 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_juice_xh",
    category: "原料",
    name: "草莓浓缩果汁 · 1kg",
    spec: { extra: "29.9/瓶" },
    supplier_id: "sup_xh",
    base_unit: "瓶",
    price_per_unit: 29.9,
    units_per_pack: 12,
    sell_by_pack: false,
    moq: 12,
    stock: 540,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 18, free_over: 800 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_yy_yl",
    category: "原料",
    name: "椰果 · 1kg/袋",
    spec: { extra: "9.8/袋" },
    supplier_id: "sup_yl",
    base_unit: "袋",
    price_per_unit: 9.8,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 20,
    stock: 1600,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_tea_yl",
    category: "原料",
    name: "茉莉绿茶 · 500g/袋",
    spec: { extra: "18/袋" },
    supplier_id: "sup_yl",
    base_unit: "袋",
    price_per_unit: 18,
    units_per_pack: 10,
    sell_by_pack: false,
    moq: 10,
    stock: 800,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 18, free_over: 800 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_pearl_yl",
    category: "原料",
    name: "彩色珍珠粉圆 · 900g/袋",
    spec: { extra: "9.2/袋" },
    supplier_id: "sup_yl",
    base_unit: "袋",
    price_per_unit: 9.2,
    units_per_pack: 20,
    sell_by_pack: false,
    moq: 20,
    stock: 1100,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 15, free_over: 600 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_ice_xz",
    category: "设备",
    name: "商用制冰机 60kg/天",
    spec: { extra: "3280/台" },
    supplier_id: "sup_xz",
    base_unit: "台",
    price_per_unit: 3280,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 26,
    lead_time_hours: 120,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_sugar_xz",
    category: "设备",
    name: "16 键定量果糖机",
    spec: { extra: "640/台" },
    supplier_id: "sup_xz",
    base_unit: "台",
    price_per_unit: 640,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 48,
    lead_time_hours: 120,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_icecream_xz",
    category: "设备",
    name: "台式冰淇淋机",
    spec: { extra: "4980/台" },
    supplier_id: "sup_xz",
    base_unit: "台",
    price_per_unit: 4980,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 18,
    lead_time_hours: 144,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 广东·广州 供应商直供报价',
  },
  {
    id: "sku_sugar_cy",
    category: "设备",
    name: "8 键果糖机",
    spec: { extra: "520/台" },
    supplier_id: "sup_cy",
    base_unit: "台",
    price_per_unit: 520,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 60,
    lead_time_hours: 120,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 上海 供应商直供报价',
  },
  {
    id: "sku_ice_jl",
    category: "设备",
    name: "商用制冰机 100kg/天",
    spec: { extra: "5600/台" },
    supplier_id: "sup_jl",
    base_unit: "台",
    price_per_unit: 5600,
    units_per_pack: 1,
    sell_by_pack: false,
    moq: 1,
    stock: 12,
    lead_time_hours: 144,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 江苏·南京 供应商直供报价',
  },
  {
    id: "sku_glove_hc",
    category: "耗材",
    name: "丁腈手套 · 100 只/盒",
    spec: { extra: "18.5/盒" },
    supplier_id: "sup_hc",
    base_unit: "盒",
    price_per_unit: 18.5,
    units_per_pack: 10,
    sell_by_pack: false,
    moq: 10,
    stock: 800,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 500 },
    source: '演示商品库 · 山东·青岛 供应商直供报价',
  },
  {
    id: "sku_apron_hc",
    category: "耗材",
    name: "一次性围裙 · 100 条/包",
    spec: { extra: "22/包" },
    supplier_id: "sup_hc",
    base_unit: "包",
    price_per_unit: 22,
    units_per_pack: 5,
    sell_by_pack: false,
    moq: 5,
    stock: 460,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 500 },
    source: '演示商品库 · 山东·青岛 供应商直供报价',
  },
  {
    id: "sku_uniform_yw",
    category: "耗材",
    name: "店员工服 · 短袖",
    spec: { extra: "58/件" },
    supplier_id: "sup_yw",
    base_unit: "件",
    price_per_unit: 58,
    units_per_pack: 10,
    sell_by_pack: false,
    moq: 10,
    stock: 300,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 12, free_over: 500 },
    source: '演示商品库 · 浙江·金华 供应商直供报价',
  },
  {
    id: "sku_apron_yw",
    category: "耗材",
    name: "防水围裙",
    spec: { extra: "16/条" },
    supplier_id: "sup_yw",
    base_unit: "条",
    price_per_unit: 16,
    units_per_pack: 10,
    sell_by_pack: false,
    moq: 10,
    stock: 500,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 12, free_over: 500 },
    source: '演示商品库 · 浙江·金华 供应商直供报价',
  },

  {
    id: 'sku_b1000_hl',
    category: '打包盒',
    name: '1000ml 一次性打包盒 · 带盖（华联直供）',
    spec: { volume_ml: 1000, lid: true, material: 'PP 食品级', extra: '圆形' },
    supplier_id: 'sup_hl',
    base_unit: '个',
    price_per_unit: 0.178,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 10000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 10, free_over: 700 },
    source: '演示商品库 · 浙江·温州 供应商直供报价',
  },
  {
    id: 'sku_b1000_js',
    category: '打包盒',
    name: '1000ml 一次性打包盒 · 带盖（佳塑直供）',
    spec: { volume_ml: 1000, lid: true, material: 'PP 食品级', extra: '圆形' },
    supplier_id: 'sup_js',
    base_unit: '个',
    price_per_unit: 0.186,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 8000,
    lead_time_hours: 72,
    freight: { type: 'flat', amount: 12, free_over: 600 },
    source: '演示商品库 · 浙江·宁波 供应商直供报价',
  },
  {
    id: 'sku_bcup500_js',
    category: '杯具',
    name: '500ml PET 冷饮杯（佳塑直供）',
    spec: { extra: '0.45/个' },
    supplier_id: 'sup_js',
    base_unit: '个',
    price_per_unit: 0.46,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 9000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 600 },
    source: '演示商品库 · 浙江·宁波 供应商直供报价',
  },
  {
    id: 'sku_bfilm_xg',
    category: '包材辅料',
    name: '奶茶封口膜 90/95 口径（星冠直供）',
    spec: { extra: '37.5/卷' },
    supplier_id: 'sup_xg',
    base_unit: '卷',
    price_per_unit: 36.8,
    units_per_pack: 4,
    sell_by_pack: false,
    moq: 4,
    stock: 500,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 10, free_over: 300 },
    source: '演示商品库 · 浙江·金华 供应商直供报价',
  },
  {
    id: "sku_b750_sf",
    category: "打包盒",
    name: "750ml 打包盒（整箱装）· 带盖",
    spec: { extra: "0.15/个" },
    supplier_id: "sup_sf",
    base_unit: "个",
    price_per_unit: 0.15,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 20000,
    lead_time_hours: 24,
    freight: { type: 'free', amount: 0, free_over: 0 },
    source: '演示商品库 · 广东·东莞 供应商直供报价',
  },
  {
    id: "sku_b1500_hf",
    category: "打包盒",
    name: "1500ml 打包盒 · 带盖",
    spec: { extra: "0.32/个" },
    supplier_id: "sup_hf",
    base_unit: "个",
    price_per_unit: 0.32,
    units_per_pack: 500,
    sell_by_pack: false,
    moq: 500,
    stock: 6000,
    lead_time_hours: 48,
    freight: { type: 'flat', amount: 12, free_over: 800 },
    source: '演示商品库 · 浙江·金华 供应商直供报价',
  },
];

const constraints = require('./constraints');

const CATEGORY_KEYWORDS = {
  打包盒: ['打包盒', '餐盒', '饭盒', '外卖盒', '快餐盒', '打包碗', '盒子', '餐碗'],
  一次性手套: ['手套'],
  餐巾纸: ['餐巾纸', '纸巾', '抽纸', '纸抽', '餐纸'],
  原料: ['糖浆', '珍珠', '茶叶', '茶基底', '奶基底', '果酱', '椰乳', '粉圆'],
  设备: ['封口机', '封杯机', '封杯', '设备'],
  耗材: ['吸管', '纸袋', '手提袋', '工服', '围裙', '耗材'],
  杯具: ['奶茶杯', '塑料杯', '纸杯', '杯盖', '注塑杯', 'PET 杯'],
  包材辅料: ['封口膜', '铝箔', '杯套', '包装膜', '打包膜'],
};

const CATEGORY_VOLUMES = {
  打包盒: [500, 750, 1000],
};

function getSupplier(id) {
  if (id === reportService.SELLER) return {id, name: '本应用签约商户（自营服务）'};
  return SUPPLIERS[id] || { id, name: '未知供应商', city: '-', rating: 0, deals: 0, tags: [] };
}

function getProduct(id) {
  if (id === reportService.SKU) return reportService.product();
  return PRODUCTS.find((p) => p.id === id) || null;
}

function detectCategory(text) {
  for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS)) {
    if (words.some((w) => text.includes(w))) return cat;
  }
  return null;
}

function specText(p) {
  const s = p.spec || {};
  const bits = [];
  if (s.volume_ml) bits.push(`${s.volume_ml}ml`);
  if (s.lid) bits.push('带盖');
  if (s.material) bits.push(s.material);
  if (s.count_per_pack) bits.push(`${s.count_per_pack} 只/包`);
  if (s.extra) bits.push(s.extra);
  return bits.join(' · ');
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** 把预计到货时间对齐到供应商工作时间（9:00–18:00），避免出现凌晨到货 */
function workdayEta(hours) {
  const d = new Date(Date.now() + hours * 3600 * 1000);
  const h = d.getHours();
  if (h >= 18) {
    d.setDate(d.getDate() + 1);
    d.setHours(11, 0, 0, 0);
  } else if (h < 9) {
    d.setHours(10, 0, 0, 0);
  }
  return d;
}

function fmtEtaDate(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 把用户输入的“只 / 个 / 箱 / 抽”等数量换算成商品的 base_unit。
 * 例：手套 100 只/包，用户说“500 只” -> 5 包；“1 箱” -> units_per_pack 包。
 */
function convertToBase(p, qty, unit) {
  const n = Math.max(0, Number(qty) || 0);
  const base = p.base_unit;
  if (!unit || unit === base) return { qty: n, note: null };
  if (unit === '箱') {
    const per = Number(p.units_per_pack) || 1;
    return { qty: n * per, note: `${n}箱 × ${per}${base}` };
  }
  if (base === '个' && (unit === '只' || unit === '个')) return { qty: n, note: null };
  if (base === '包' && ['只', '个', '抽', '张'].includes(unit)) {
    const per = Number(p.spec && p.spec.count_per_pack) || 1;
    if (per > 0) return { qty: n / per, note: `${n}${unit} ÷ ${per}${unit}/包` };
  }
  return { qty: n, note: `单位「${unit}」暂按「${base}」处理`, unknown: true };
}

/**
 * 按需求数量生成报价（PRD 6.2：比价使用实际采购总额，按箱需换算）
 */
function quote(p, wantQty, wantUnit) {
  const inputQty = Math.max(0, Number(wantQty) || 0);
  const conv = convertToBase(p, inputQty, wantUnit);
  const want = conv.qty;
  const warnings = [];
  if (conv.note) warnings.push(conv.note);

  // 1) 起订量
  let billable = Math.max(want, p.moq);
  if (want > 0 && want < p.moq) {
    warnings.push(`低于起订量 ${p.moq}${p.base_unit}，按 ${p.moq}${p.base_unit} 起订`);
  }

  // 2) 整箱向上取整
  let packs = null;
  if (p.sell_by_pack) {
    const rawPacks = billable / p.units_per_pack;
    packs = Math.max(1, Math.ceil(rawPacks));
    const rounded = packs * p.units_per_pack;
    if (rounded !== billable) {
      warnings.push(`整箱起售（${p.units_per_pack}${p.base_unit}/箱），实际购买 ${rounded}${p.base_unit}`);
      billable = rounded;
    }
    packs = packs;
  }

  const goods = round2(billable * p.price_per_unit);

  // 3) 运费
  let freight = 0;
  if (p.freight && p.freight.type === 'flat') {
    const freeOver = p.freight.free_over || Infinity;
    freight = goods >= freeOver ? 0 : p.freight.amount;
  }
  const total = round2(goods + freight);

  // 4) 库存
  const stockOk = p.stock >= billable;

  // 5) 预计到货（对齐工作时间）
  const etaD = p.service ? new Date(Date.now() + p.lead_time_hours * 3600000) : workdayEta(p.lead_time_hours);

  return {
    sku_id: p.id,
    name: p.name,
    category: p.category,
    spec_text: specText(p),
    supplier: getSupplier(p.supplier_id),
    base_unit: p.base_unit,
    want_qty: want,
    want_qty_input: inputQty,
    want_unit: wantUnit || p.base_unit,
    unit_note: conv.note,
    unknown_unit: !!conv.unknown,
    billable_qty: billable,
    moq: p.moq,
    packs,
    packs_text: packs ? `${packs} 箱 × ${p.units_per_pack}${p.base_unit}` : null,
    price_per_unit: p.price_per_unit,
    goods_amount: goods,
    freight,
    total,
    lead_time_hours: p.lead_time_hours,
    stock: p.stock,
    stock_ok: stockOk,
    source: p.source,
    warnings,
    last_used: !!p.last_used,
    eta: etaD.toISOString(),
    eta_text: fmtEtaDate(etaD) + ' 前',
  };
}

/**
 * 检索候选商品并生成报价
 * @returns {{available:Array, unavailable:Array, category:boolean}}
 */
function search(opts) {
  const { category, volume_ml, qty, qty_unit, budget, deadline, supplier_pref, last_supplier_id } = opts;
  if (!category) return { available: [], unavailable: [] };

  let pool = PRODUCTS.filter((p) => p.category === category);
  // 容量只对“打包盒”这类以 ml 标规格的商品生效，避免切品类后残留旧容量把候选清空
  if (volume_ml && (CATEGORY_VOLUMES[category] || []).length) {
    pool = pool.filter((p) => (p.spec.volume_ml || 0) === Number(volume_ml));
  }

  const available = [];
  const unavailable = [];
  for (const p of pool) {
    const q = quote(p, qty, qty_unit);
    q.constraints = constraints.evaluate(p, q, opts);
    q.over_budget = q.constraints.failures.some(c => c.key === 'budget');
    q.over_amount = q.over_budget && Number.isFinite(Number(budget)) ? round2(Math.max(0, q.total - Number(budget))) : 0;
    q.deadline_ok = !q.constraints.failures.some(c => c.key === 'deadline');
    q.rejection_reasons = q.constraints.failures.map(c => c.reason);
    q.warnings.push(...q.rejection_reasons);
    let score = Math.max(0, 30 - q.total / 10);
    const reasons = ['已通过预算、交期、库存与规格校验（按已设置条件）'];
    if (supplier_pref === 'last' && last_supplier_id && p.supplier_id === last_supplier_id) {
      score += 40;
      reasons.push('满足硬性条件，优先上次采购的店铺');
    }
    if (deadline && q.deadline_ok) { score += 15; reasons.push('预计到货满足截止时间'); }
    if (q.freight === 0) { score += 6; reasons.push('包邮'); }
    if (q.packs) { score += 3; reasons.push(`整箱装，折算 ¥${(q.total / q.billable_qty).toFixed(3)}/${q.base_unit}`); }
    q.score = Math.round(score * 10) / 10;
    q.reasons = q.constraints.eligible ? reasons : q.rejection_reasons;
    q.savings_text = null;
    (q.constraints.eligible ? available : unavailable).push(q);
  }

  available.sort((a, b) => b.score - a.score);

  if (available.length) available[0].best = true;

  // 最优项省多少钱提示
  if (available.length > 1) {
    const maxTotal = Math.max(...available.map((q) => q.total));
    for (const q of available) {
      if (maxTotal > q.total) {
        q.savings_text = `比最高价方案省 ¥${(maxTotal - q.total).toFixed(2)}`;
      }
    }
    available[0].best = true;
  }

  return { available, unavailable };
}

function fmtEta(hours) {
  return fmtEtaDate(workdayEta(hours)) + ' 前';
}

module.exports = {
  SUPPLIERS,
  PRODUCTS,
  CATEGORY_KEYWORDS,
  CATEGORY_VOLUMES,
  getSupplier,
  getProduct,
  detectCategory,
  specText,
  convertToBase,
  quote,
  search,
  fmtEta,
};
