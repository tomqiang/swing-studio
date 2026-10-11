const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');

// Stage an immutable, byte-identical copy. The importer owns rollback until
// source metadata, clips and their evidence commit in the same transaction.
async function stageSource(store, file, name, signal) {
  const owner = store.needUser().id, id = randomUUID(), ext = path.extname(file).toLowerCase();
  const relativePath = path.join('sources', owner, id + ext);
  const destination = path.join(store.root, relativePath);
  await fsp.mkdir(path.dirname(destination), {recursive:true});
  const hash = createHash('sha256'); let bytes = 0;
  try {
    await pipeline(fs.createReadStream(file), new Transform({transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 ** 3) return done(Error('原片超过 2 GB。'));
      hash.update(chunk); done(null, chunk);
    }}), fs.createWriteStream(destination, {flags:'wx'}), {signal});
    if (!bytes || store.needUser().id !== owner) throw Error('原片为空或用户已切换。');
    const sha256 = hash.digest('hex');
    const existing = store.db.prepare('SELECT * FROM sources WHERE user_id=? AND sha256=?').get(owner,sha256);
    if (existing) {
      // Do not reuse a missing or externally altered archive silently.
      const archived = store.sourceFile(existing.id);
      const check = createHash('sha256');
      for await (const chunk of fs.createReadStream(archived)) { if(signal?.aborted)throw Error('已取消保存原片。');check.update(chunk); }
      if (check.digest('hex') !== sha256) throw Error('已保存的同一原片校验失败，请保留外部原文件并检查资料库。');
      await fsp.rm(destination); return {record:existing,newFile:null};
    }
    return {record:{id,user_id:owner,relative_path:relativePath,sha256,bytes,name:path.basename(name),created_at:new Date().toISOString()},newFile:destination};
  } catch(e) { await fsp.rm(destination,{force:true}); throw e; }
}
module.exports = {stageSource};
