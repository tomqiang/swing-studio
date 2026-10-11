const path=require('node:path');
const sharp=require(process.env.SHARP_PATH||'sharp');
sharp(path.join(__dirname,'../renderer/icon.svg')).png().toFile(path.join(__dirname,'../renderer/icon.png'));
