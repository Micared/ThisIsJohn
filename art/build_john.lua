-- Builds John_Assistant.aseprite from John_Idle + John_Talking (which are only read).
-- Every expression is a row in FRAMES at the bottom: edit a row, re-run, done.
local DIR = app.params["dir"] or "@DIR@"  -- folder holding the .aseprite files
local pc = app.pixelColor
local K, SKIN = pc.rgba(0,0,0,255), pc.rgba(238,195,154,255)
local WHITE, RED = pc.rgba(255,255,255,255), pc.rgba(172,50,50,255)
local BLUE, CLEAR = pc.rgba(120,190,240,255), pc.rgba(0,0,0,0)

local function flat(spr, i) local im = Image(spr.spec); im:drawSprite(spr, i); return im end
local idle = app.open(DIR.."/John_Idle.aseprite")
local talk = app.open(DIR.."/John_Talking.aseprite")
local OPEN, SHUT, TALK = flat(idle,1), flat(idle,3), flat(talk,1)
local W, H = idle.width, idle.height
idle:close(); talk:close()

-- ---------- eye masks, traced from the original drawing ----------
local bx0,by0,bx1,by1 = 112,160,322,310
local out, stack = {}, {{218,240}}
while #stack > 0 do
  local p = table.remove(stack); local x,y = p[1],p[2]; local k = y*W+x
  if x>=bx0 and x<=bx1 and y>=by0 and y<=by1 and not out[k] and OPEN:getPixel(x,y)==SKIN then
    out[k] = true
    stack[#stack+1]={x+1,y}; stack[#stack+1]={x-1,y}; stack[#stack+1]={x,y+1}; stack[#stack+1]={x,y-1}
  end
end
local EYES = {
  {x0=117,y0=163,x1=200,y1=300, p={141,214,169,241}},
  {x0=233,y0=175,x1=315,y1=307, p={265,227,289,252}},
}
for _,e in ipairs(EYES) do
  e.inside, e.line, e.pupil = {}, {}, {}
  for y=e.y0,e.y1 do for x=e.x0,e.x1 do
    if not out[y*W+x] then
      local inP = x>=e.p[1] and x<=e.p[3] and y>=e.p[2] and y<=e.p[4]
      local isLine
      if y<230 then isLine = SHUT:getPixel(x,y)==K else isLine = OPEN:getPixel(x,y)==K and not inP end
      if isLine then e.line[#e.line+1]={x,y} else e.inside[y*W+x]=true end
      if inP and OPEN:getPixel(x,y)==K then e.pupil[#e.pupil+1]={x,y} end
    end
  end end
  e.cx, e.hw = (e.x0+e.x1)/2, (e.x1-e.x0)/2
end

-- ---------- marker pen ----------
local function put(im,x,y,c) if x>=0 and y>=0 and x<W and y<H then im:drawPixel(x,y,c) end end
local function dab(im,x,y,r,c)
  for j=-math.ceil(r),math.ceil(r) do for i=-math.ceil(r),math.ceil(r) do
    if i*i+j*j <= r*r then put(im, math.floor(x+i+0.5), math.floor(y+j+0.5), c) end
  end end
end
local function curve(p, closed)
  local o, n = {}, #p
  local function at(i) if closed then return p[(i-1)%n+1] end return p[math.max(1,math.min(n,i))] end
  for i=1,(closed and n or n-1) do
    local a,b,c,d = at(i-1),at(i),at(i+1),at(i+2)
    for s=0,23 do local t=s/24; local r={}
      for q=1,2 do r[q]=0.5*(2*b[q]+(c[q]-a[q])*t+(2*a[q]-5*b[q]+4*c[q]-d[q])*t*t+(3*b[q]-a[q]-3*c[q]+d[q])*t^3) end
      o[#o+1]=r end
  end
  if not closed then o[#o+1]=p[n] end
  return o
end
local function stroke(im,p,closed,r,c) for _,q in ipairs(curve(p,closed)) do dab(im,q[1],q[2],r or 3,c or K) end end
local function fill(im,p,c)
  local q = curve(p,true); local y0,y1=1e9,-1e9
  for _,v in ipairs(q) do y0=math.min(y0,v[2]); y1=math.max(y1,v[2]) end
  for y=math.floor(y0),math.ceil(y1) do local xs={}
    for i=1,#q do local a,b=q[i],q[i%#q+1]
      if (a[2]<=y)~=(b[2]<=y) then xs[#xs+1]=a[1]+(y-a[2])/(b[2]-a[2])*(b[1]-a[1]) end end
    table.sort(xs)
    for i=1,#xs-1,2 do for x=math.ceil(xs[i]),math.floor(xs[i+1]) do put(im,x,y,c) end end
  end
end
local function yAt(c,x) for i=1,#c-1 do if c[i][1]<=x and x<=c[i+1][1] then return c[i][2] end end end

-- ---------- eyelids ----------
-- "open"/"shut" = original pixels, "wide" = no lid, "arc" = happy ^ eye,
-- {l,r} = upper lid height left/right, {l,r,low=y} adds a raised lower lid
local function lid(im,e,s)
  if s=="wide" then return end
  for k in pairs(e.inside) do
    local x,y = k%W, k//W; local c
    if s=="open" then
      local v=OPEN:getPixel(x,y)
      local inP=x>=e.p[1] and x<=e.p[3] and y>=e.p[2] and y<=e.p[4]
      if v==SKIN or (v==K and not inP) then c=v end
    elseif s=="shut" then c=SHUT:getPixel(x,y)
    elseif s=="arc" then
      local u=(x-e.cx)/e.hw; local ly=e.y0+62+34*u*u
      c = math.abs(y-ly)<=3.2 and K or SKIN
    else
      local t=(x-e.x0)/(e.x1-e.x0); local ly=s[1]+(s[2]-s[1])*t+1.5*math.sin(t*7)
      if y<ly-3 then c=SKIN elseif y<=ly+3 then c=K end
      if s.low then local lo=s.low+1.5*math.sin(t*6+1)
        if y>lo+3 then c=SKIN elseif y>=lo-3 then c=K end end
    end
    if c then im:drawPixel(x,y,c) end
  end
end

-- ---------- mouths ----------
local function openMouth(im,top,bot,tt,tb)
  local a,b=curve(top),curve(bot)
  for x=math.ceil(top[1][1]),math.floor(top[#top][1]) do
    local y0,y1=yAt(a,x),yAt(b,x)
    if y0 and y1 then for y=math.floor(y0),math.floor(y1) do local c=RED
      if tt>0 and y<y0+tt then c=WHITE elseif tt>0 and y<y0+tt+5 then c=K
      elseif tb>0 and y>y1-tb then c=WHITE elseif tb>0 and y>y1-tb-5 then c=K end
      put(im,x,y,c) end end
  end
  stroke(im,top); stroke(im,bot)
end
local function copyDiff(im,src,x0,y0,x1,y1)
  for y=y0,y1 do for x=x0,x1 do local v=src:getPixel(x,y); if v~=SKIN then im:drawPixel(x,y,v) end end end
end
local MOUTH = {
  flat  = function(im) copyDiff(im,OPEN,140,350,292,422) end,
  big   = function(im) copyDiff(im,TALK,140,350,292,422) end,
  small = function(im) openMouth(im,{{166,366},{195,364},{225,367},{258,371}},{{166,366},{185,382},{222,387},{258,371}},0,0) end,
  mid   = function(im) openMouth(im,{{155,361},{190,362},{230,363},{274,368}},{{155,361},{178,391},{228,399},{274,368}},11,0) end,
  ee    = function(im) openMouth(im,{{150,360},{190,362},{235,362},{280,367}},{{150,360},{172,386},{238,391},{280,367}},12,0)
            end,
  oh    = function(im) local p={{212,349},{233,358},{238,379},{229,399},{209,403},{191,393},{187,372},{194,355}}; fill(im,p,RED); stroke(im,p,true) end,
  oo    = function(im) local p={{212,360},{225,366},{227,379},{217,389},{204,388},{197,376},{201,364}}; fill(im,p,RED); stroke(im,p,true) end,
  smile = function(im) stroke(im,{{148,360},{172,379},{208,388},{246,385},{276,366}}) end,
  grin  = function(im) openMouth(im,{{142,352},{185,362},{240,364},{286,357}},{{142,352},{168,404},{246,412},{286,357}},14,0) end,
  frown = function(im) stroke(im,{{156,390},{180,374},{212,367},{244,373},{268,390}}) end,
  wavy  = function(im) stroke(im,{{150,372},{170,363},{190,375},{212,366},{234,379},{254,369},{274,379}}) end,
  smirk = function(im) stroke(im,{{178,379},{205,378},{236,373},{260,361}}) end,
  hmm   = function(im) stroke(im,{{186,372},{212,369},{246,373}}) end,
  snore = function(im) openMouth(im,{{188,371},{210,368},{236,373}},{{188,371},{212,388},{236,373}},0,0) end,
}

-- ---------- brows ----------
local BROW = {
  up    = function(im) stroke(im,{{126,154},{150,143},{184,149}}); stroke(im,{{246,162},{272,153},{298,164}}) end,
  skew  = function(im) stroke(im,{{124,151},{150,137},{186,143}}); stroke(im,{{240,170},{268,171},{298,178}}) end,
  sad   = function(im) stroke(im,{{122,164},{152,152},{186,141}}); stroke(im,{{242,150},{270,157},{300,174}}) end,
  think = function(im) stroke(im,{{124,159},{154,154},{188,160}}); stroke(im,{{244,158},{270,144},{300,155}}) end,
}

-- ---------- extras beside the head ----------
local function bubble(im,x,y,r) dab(im,x,y,r,K); dab(im,x,y,r-5,WHITE) end
local function zed(im,x,y,s) for _,l in ipairs{{{x,y},{x+s,y-1}},{{x+s,y-1},{x+1,y+s}},{{x+1,y+s},{x+s+1,y+s}}} do stroke(im,l,false,s>24 and 3 or 2) end end
local FX = {
  dot1=function(im) bubble(im,345,140,10) end,
  dot2=function(im) bubble(im,345,140,10); bubble(im,378,112,14) end,
  dot3=function(im) bubble(im,345,140,10); bubble(im,378,112,14); bubble(im,421,80,19) end,
  q1=function(im) stroke(im,{{350,92},{362,72},{386,72},{394,92},{378,108},{371,126}},false,4); dab(im,370,146,5,K) end,
  q2=function(im) stroke(im,{{354,84},{367,65},{391,67},{397,87},{380,102},{372,119}},false,4); dab(im,369,139,5,K) end,
  z1=function(im) zed(im,338,150,18) end,
  z2=function(im) zed(im,342,142,18); zed(im,372,106,26) end,
  z3=function(im) zed(im,346,134,18); zed(im,376,98,26); zed(im,414,54,34) end,
  bang=function(im) stroke(im,{{352,84},{354,122}},false,4); dab(im,356,142,5,K); stroke(im,{{378,82},{375,121}},false,4); dab(im,374,141,5,K) end,
  ears1=function(im) stroke(im,{{338,222},{348,240},{340,260}}) end,
  ears2=function(im) stroke(im,{{338,222},{348,240},{340,260}}); stroke(im,{{354,206},{370,240},{356,276}}) end,
}
local function sweat(d) return function(im) local p={{338,142+d},{348,162+d},{345,175+d},{334,177+d},{327,167+d},{331,154+d}}; fill(im,p,BLUE); stroke(im,p,true,2) end end
FX.sweat1, FX.sweat2, FX.sweat3 = sweat(0), sweat(14), sweat(30)

-- ---------- the animations ----------
-- {tag, ms, left lid, right lid, pupil dx, dy, mouth, brow, head dx, dy, extra}
local O,S,Wd,A = "open","shut","wide","arc"
local HL,HR = {228,230},{238,240}              -- half shut
local DL,DR = {238,246},{250,246}              -- droopy (sad)
local QL,QR = {204,200,low=262},{212,216,low=270} -- squint
local FRAMES = {
  {"idle",1400,O,O,0,0,"flat"},{"idle",50,HL,HR,0,0,"flat"},{"idle",100,S,S,0,0,"flat"},{"idle",50,HL,HR,0,0,"flat"},{"idle",1800,O,O,0,0,"flat"},
  {"look_around",400,O,O,0,0,"flat"},{"look_around",70,O,O,-7,2,"flat"},{"look_around",900,O,O,-14,3,"flat"},{"look_around",100,S,S,0,0,"flat"},
  {"look_around",900,O,O,10,3,"flat"},{"look_around",70,O,O,5,2,"flat"},{"look_around",400,O,O,0,0,"flat"},
  {"talk",80,O,O,0,0,"small"},{"talk",100,O,O,0,0,"big",nil,0,-2},{"talk",80,O,O,0,0,"mid"},{"talk",100,O,O,0,0,"oh",nil,0,2},
  {"talk",80,O,O,0,0,"small"},{"talk",100,O,O,2,0,"ee"},{"talk",90,O,O,2,0,"big",nil,0,-2},{"talk",70,O,O,0,0,"flat"},
  {"talk",90,HL,HR,0,0,"mid"},{"talk",80,S,S,0,0,"oo",nil,0,2},{"talk",80,HL,HR,0,0,"small"},{"talk",100,O,O,0,0,"ee",nil,0,-2},{"talk",90,O,O,0,0,"mid"},{"talk",80,O,O,0,0,"oo"},
  {"listening",350,Wd,Wd,4,4,"hmm","up",0,0,"ears1"},{"listening",350,Wd,Wd,4,4,"hmm","up",3,-3,"ears2"},{"listening",350,Wd,Wd,4,4,"hmm","up",3,-3,"ears1"},{"listening",350,Wd,Wd,4,4,"hmm","up",0,0},
  {"thinking",280,O,O,12,-10,"smirk","think",0,0},{"thinking",280,O,O,12,-10,"smirk","think",0,0,"dot1"},{"thinking",280,O,O,12,-10,"smirk","think",0,-2,"dot2"},
  {"thinking",420,O,O,12,-10,"smirk","think",0,-2,"dot3"},{"thinking",90,S,S,0,0,"smirk","think",0,0,"dot3"},{"thinking",420,O,O,-10,-10,"hmm","think",0,0,"dot3"},
  {"happy",110,A,A,0,0,"grin","up",0,0},{"happy",90,A,A,0,0,"grin","up",0,-8},{"happy",110,A,A,0,0,"grin","up",0,-12},{"happy",90,A,A,0,0,"grin","up",0,-6},{"happy",130,A,A,0,0,"grin","up",0,3},
  {"wink",250,O,O,0,0,"smile","up"},{"wink",60,O,HR,0,0,"smile","up"},{"wink",380,O,A,0,0,"grin","skew",3,-2},{"wink",60,O,HR,0,0,"smile","up"},{"wink",300,O,O,0,0,"smile"},
  {"confused",320,O,QR,0,0,"wavy","skew",0,0,"q1"},{"confused",320,O,QR,0,0,"wavy","skew",3,-2,"q2"},{"confused",320,O,QR,-6,0,"wavy","skew",3,-2,"q1"},{"confused",320,O,QR,-6,0,"wavy","skew",0,0,"q2"},
  {"surprised",60,O,O,0,0,"small","up",0,3},{"surprised",120,Wd,Wd,0,6,"oh","up",0,-12,"bang"},{"surprised",120,Wd,Wd,0,6,"oh","up",0,-7,"bang"},{"surprised",450,Wd,Wd,0,6,"oh","up",0,-9,"bang"},
  {"error",260,DL,DR,0,28,"frown","sad",0,3,"sweat1"},{"error",260,DL,DR,0,28,"frown","sad",0,4,"sweat2"},{"error",260,DL,DR,0,28,"frown","sad",0,5,"sweat3"},{"error",500,DL,DR,0,28,"frown","sad",0,4},
  {"sleeping",500,S,S,0,0,"hmm",nil,0,2},{"sleeping",500,S,S,0,0,"snore",nil,0,4,"z1"},{"sleeping",500,S,S,0,0,"snore",nil,0,6,"z2"},{"sleeping",700,S,S,0,0,"snore",nil,0,6,"z3"},{"sleeping",500,S,S,0,0,"hmm",nil,0,4},
}

-- ---------- assemble ----------
local spr = Sprite(W,H,ColorMode.RGB)
local L = {}
for i,n in ipairs{"Head","Eye whites","Pupils","Eyelids","Eye outline","Mouth","Brows","Extras"} do
  L[n] = i==1 and spr.layers[1] or spr:newLayer(); L[n].name=n end
local head = OPEN:clone()
for y=350,422 do for x=140,292 do head:drawPixel(x,y,SKIN) end end
for _,e in ipairs(EYES) do for y=e.y0,e.y1 do for x=e.x0,e.x1 do if not out[y*W+x] then head:drawPixel(x,y,SKIN) end end end end
local whites, lines = Image(W,H), Image(W,H)
for _,e in ipairs(EYES) do
  for k in pairs(e.inside) do whites:drawPixel(k%W,k//W,WHITE) end
  for _,p in ipairs(e.line) do lines:drawPixel(p[1],p[2],K) end
end
local function cel(name,f,im,dx,dy)
  local b = im:shrinkBounds(); if b.isEmpty then return end
  spr:newCel(L[name], f, Image(im,b), Point(b.x+dx,b.y+dy))
end
for i,f in ipairs(FRAMES) do
  if i>1 then spr:newEmptyFrame(i) end
  spr.frames[i].duration = f[2]/1000
  local dx,dy = f[9] or 0, f[10] or 0
  cel("Head",i,head,dx,dy); cel("Eye whites",i,whites,dx,dy); cel("Eye outline",i,lines,dx,dy)
  local pu,li,mo,br,fx = Image(W,H),Image(W,H),Image(W,H),Image(W,H),Image(W,H)
  for _,e in ipairs(EYES) do for _,p in ipairs(e.pupil) do
    local x,y=p[1]+f[5],p[2]+f[6]; if e.inside[y*W+x] then pu:drawPixel(x,y,K) end end end
  lid(li,EYES[1],f[3]); lid(li,EYES[2],f[4])
  MOUTH[f[7]](mo); if f[8] then BROW[f[8]](br) end; if f[11] then FX[f[11]](fx) end
  cel("Pupils",i,pu,dx,dy); cel("Eyelids",i,li,dx,dy); cel("Mouth",i,mo,dx,dy); cel("Brows",i,br,dx,dy); cel("Extras",i,fx,0,0)
end
local a=1
for i=1,#FRAMES do if i==#FRAMES or FRAMES[i+1][1]~=FRAMES[i][1] then
  local t=spr:newTag(a,i); t.name=FRAMES[i][1]; a=i+1 end end
-- self-check: frame 1 / shut / big must equal the original art
local function diff(i,src) local g=flat(spr,i); local n=0
  for y=0,H-1 do for x=0,W-1 do local p,q=g:getPixel(x,y),src:getPixel(x,y)
    if p~=q and not (pc.rgbaA(p)==0 and pc.rgbaA(q)==0) then n=n+1 end end end return n end
print("frames",#spr.frames,"tags",#spr.tags,"px differing from original: idle",diff(1,OPEN),"blink",diff(3,SHUT))
spr:saveAs(DIR.."/John_Assistant.aseprite")
