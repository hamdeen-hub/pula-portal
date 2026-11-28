/**
 * Code.gs - PULA Portal Web App Entry Point
 * โรงเรียนบ้านปูลาเจ๊ะมูดอ สพป.นราธิวาส เขต 2
 */

function doGet(e) {
  const template = HtmlService.createTemplateFromFile('index');

  // ส่งข้อมูลเริ่มต้นฝังไปกับหน้าเว็บทันที (Zero-Wait First Paint)
  let initialData = {
    apps: [],
    categories: CONFIG.DEFAULT_CATEGORIES.map((c, idx) => ({
      id: 'default-' + idx,
      name: c.name,
      icon: c.icon,
      order: c.order
    })),
    settings: {
      announcementEnabled: false,
      announcementText: '',
      announcementType: 'info'
    },
    generatedAt: Date.now()
  };

  try {
    initialData = getBootstrapData(false);
  } catch (err) {
    console.error('doGet initialData error:', err);
  }

  // ป้องกัน </script> ใน JSON ไม่ให้ทำลายแท็ก script ของหน้าเว็บ
  template.initialDataJson = JSON.stringify(initialData).replace(/</g, '\\u003c');

  return template
    .evaluate()
    .setTitle('PULA Portal | โรงเรียนบ้านปูลาเจ๊ะมูดอ')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Helper สำหรับดึงไฟล์ HTML ย่อย (style.html, script.html) มาแทรกใน index.html
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
