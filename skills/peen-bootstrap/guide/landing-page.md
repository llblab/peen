# Create and inspect a small landing page

Run this in an empty scratch folder with Node.js 22+ and `npx` available. No account or API key is needed.

```bash
set -e
npx --yes @divlet/peen edit --script - --out landing.pen <<'JS'
const page = Pages()[0].id
SetVariables({ ink: {type:"color",value:"#EDF8F3"}, mint: {type:"color",value:"#A6E3B8"} })
const hero = Insert(page,{type:"frame",name:"Landing hero",width:960,height:520,layout:"vertical",padding:[60,72],gap:24,justifyContent:"center",fill:"#102521"})
Insert(hero,{type:"text",name:"Eyebrow",content:"FIELD GUIDE  /  01",fontSize:14,fontWeight:"700",letterSpacing:2,fill:"$mint"})
Insert(hero,{type:"text",name:"Title",content:"Make room for good work.",fontFamily:"Inter",fontSize:56,fontWeight:"700",fill:"$ink"})
Insert(hero,{type:"text",name:"Summary",content:"A local canvas for the ideas you want to keep, revise, and share on your own terms.",fontSize:22,textGrowth:"fixed-width",width:540,fill:"#B4CFC3"})
const button = Insert(hero,{type:"frame",name:"Start button",width:176,height:48,layout:"horizontal",justifyContent:"center",alignItems:"center",cornerRadius:8,fill:"$mint",reusable:true})
Insert(button,{type:"text",name:"Button label",content:"Open the guide",fontSize:16,fontWeight:"700",fill:"#102521"})
JS
npx --yes @divlet/peen pages landing.pen
npx --yes @divlet/peen search landing.pen --name "Landing hero" --type frame --limit 1
npx --yes @divlet/peen render landing.pen --out landing.png
```

The output is an editable `landing.pen` and a `960 × 520` preview. Take the frame ID from the search result to run `npx --yes @divlet/peen get landing.pen --id <id> --depth 2`. For another revision choose a new output path with `npx --yes @divlet/peen edit`.
