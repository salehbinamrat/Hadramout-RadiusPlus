// Syntax-only gate for every TypeScript/TSX source. Uses installed frontend TypeScript.
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
const root=fileURLToPath(new URL('../src/',import.meta.url));
let count=0,errors=0;
function walk(dir){
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,entry.name);
    if(entry.isDirectory()){walk(path);continue;}
    if(!entry.isFile()||!(/\.tsx?$/.test(entry.name)))continue;
    const src=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,entry.name.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
    count++;
    for(const diagnostic of src.parseDiagnostics){
      const pos=src.getLineAndCharacterOfPosition(diagnostic.start??0);
      console.error(relative(root,path)+':'+(pos.line+1)+':'+(pos.character+1)+' TS'+diagnostic.code+' '+ts.flattenDiagnosticMessageText(diagnostic.messageText,' '));
      errors++;
    }
  }
}
walk(root);
if(!count||errors){console.error('Syntax check failed: '+errors+' diagnostics in '+count+' files');process.exitCode=1;}
else console.log('PASS: parsed '+count+' frontend TS/TSX files without syntax diagnostics.');
