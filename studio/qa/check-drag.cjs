// Optional browser regression: run Studio, then use a development environment with Playwright.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    await page.goto(process.env.STUDIO_TEST_URL || 'http://127.0.0.1:43127/studio/');
    await page.locator('#add-slide').click();
    const slide = page.locator('#stage .oc-slide-stage');
    const title = slide.locator('.oc-slide-title').first();
    const box = await title.boundingBox();
    assert.ok(box);
    const x=box.x+20, y=box.y+16;
    await page.evaluate(() => {
      document.addEventListener('pointerdown', e => {window.testPointerId=e.pointerId}, {capture:true, once:true});
    });
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.locator('#object-inspector').waitFor({state:'visible'});
    assert.equal(await slide.locator('.oc-slide-handle').count(),8);
    const before=Number(await page.locator('#geo-x').inputValue());
    await page.mouse.move(x+25,y+18,{steps:5});
    const during=Number(await page.locator('#geo-x').inputValue());
    assert.ok(during>before);
    await page.locator('#stage').evaluate(el=>el.releasePointerCapture(window.testPointerId));
    await page.mouse.up();
    assert.equal(Number(await page.locator('#geo-x').inputValue()),during);
    const east = await slide.locator('[data-corner="e"]').boundingBox();
    const width=Number(await page.locator('#geo-w').inputValue());
    await page.mouse.move(east.x+east.width/2,east.y+east.height/2);
    await page.mouse.down();
    await page.mouse.move(east.x-25,east.y+east.height/2,{steps:5});
    const resized=Number(await page.locator('#geo-w').inputValue());
    assert.ok(resized<width);
    await page.mouse.up();
    assert.equal(Number(await page.locator('#geo-w').inputValue()),resized);
    await page.locator('#undo').click();
    assert.equal(Number(await page.locator('#geo-w').inputValue()),width);
    console.log('PASS direct move, lost capture, live inspector, edge resize and single-step undo.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
