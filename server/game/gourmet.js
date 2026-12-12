// 大胃王道具的唯一真源：名称一律由 itemId 推导，前端/日志/接口都读这里
'use strict';

const GOURMET_ITEMS = {
  990103: '萌新大胃王',
  990104: '精英大胃王',
  990105: '王牌大胃王',
};

const GOURMET_IDS = Object.keys(GOURMET_ITEMS).map(Number);

/** itemId → 名称；未知则回退 `道具 <id>` */
function gourmetName(itemId, fallback) {
  const id = Number(itemId);
  if (GOURMET_ITEMS[id]) return GOURMET_ITEMS[id];
  return fallback || `道具 ${itemId}`;
}

function isGourmet(itemId) {
  return GOURMET_IDS.includes(Number(itemId));
}

module.exports = { GOURMET_ITEMS, GOURMET_IDS, gourmetName, isGourmet };
