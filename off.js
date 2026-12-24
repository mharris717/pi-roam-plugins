// usage: node off.js name  (plugin already switched off): what each file opens on
const n=process.argv[2];const {K}=require('./k.js');require('./lib.js').run(async({page,shot,sleep})=>{const k=K(page);
for(const f of ['arch.drawio','flow.drawio.svg','stock.csv','notes.md','orders.xlsx','review.docx']){await k.open(f);await sleep(f.includes('draw')?3000:1300);
let menu='(none)',now='';try{now=await k.footer().innerText({timeout:900});await k.footer().click();await sleep(200);menu=(await page.locator('[role^=menuitem],[role=option]').allInnerTexts()).join(',');await page.keyboard.press('Escape');}catch{}
console.log(n,f,'| now',now,'| menu',menu,'| alert',(await page.locator('[role=alert]:visible').allInnerTexts()).join(';'));if(['flow.drawio.svg','orders.xlsx','stock.csv'].includes(f))await shot('off-'+n+'-'+f);}
console.log((await k.ran('[api]',15000)).split('\n').filter(l=>/rcarmo|TIMEOUT/.test(l)).join(' ').slice(0,900));
},58000);
