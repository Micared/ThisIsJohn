-- Crops an in-memory copy to the area John uses, then writes the sprite sheet. Never saves the sprite.
local spr = app.open(app.params["src"])
spr:crop(85, 35, 375, 490)
app.command.ExportSpriteSheet{ ui=false, askOverwrite=false, type=SpriteSheetType.PACKED,
  textureFilename=app.params["out"].."/john.png", dataFilename=app.params["out"].."/john.json",
  dataFormat=SpriteSheetDataFormat.JSON_ARRAY, listTags=true }
