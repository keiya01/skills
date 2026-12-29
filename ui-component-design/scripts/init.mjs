import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve, relative, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const destination = process.argv[2]
if (!destination) throw Error('Usage: node scripts/init.mjs <project-root>/design-system')
const root = resolve(destination)
await mkdir(root, { recursive: true })
if ((await readdir(root)).length) throw Error('Destination must be empty; preserve existing boards.')
const template = fileURLToPath(new URL('../board/', import.meta.url))
const excluded = new Set(['node_modules','dist','.generated','.swift-build','.build','.git','review-snapshots','reviews','review-revisions'])
await cp(template, root, { recursive:true, filter:p => !relative(template,p).split(/[\\/]/).some(part => excluded.has(part)), errorOnExist:true, force:false })
const config = JSON.parse(await readFile(join(root,'board.config.json'),'utf8'))
config.projectRoot = '..'
config.title = basename(dirname(root)) + ' · component board'
await writeFile(join(root,'board.config.json'),JSON.stringify(config,null,2)+'\n')
// The starter is authored relative to its own root; adjust target references for the new project.
for (const entry of await readdir(join(root,'components'),{withFileTypes:true})) {
  if (!entry.isDirectory()) continue
  const path = join(root,'components',entry.name,'component.json')
  const manifest = JSON.parse(await readFile(path,'utf8'))
  for (const implementation of Object.values(manifest.implementations ?? {})) {
    if (implementation.verification?.runner === 'swift-package') implementation.verification.package = relative(dirname(root),join(root,implementation.verification.package)).split('\\').join('/')
    for (const key of ['source','tests','testSupport']) {
      for (const ref of implementation[key] ?? []) ref.path = relative(dirname(root),join(root,ref.path)).split('\\').join('/')
    }
  }
  await writeFile(path,JSON.stringify(manifest,null,2)+'\n')
}
console.log('Board created:',root,'\nRun npm ci, npm run verify and npm run dev.')
