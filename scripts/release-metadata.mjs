// Build only: source revision, UTC build time and source history are not deployment events.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== sha) throw Error('Checkout SHA mismatch');
const version=JSON.parse(readFileSync('package.json','utf8')).version;
const log=execFileSync('git',['log','--format=%H%x00%cI%x00%s'],{encoding:'utf8',maxBuffer:32*1024*1024}).trim();
const commits=log.split('\n').map(line=>{
 const [sha,at,summary]=line.split('\0');return {sha,at:new Date(at).toISOString(),summary};
});
if (!commits.length || commits[0].sha!==sha) throw Error('Invalid git history');
const override=process.env.HOJ_RELEASE_NOTES;
const changes=override?override.split('\n').map(v=>v.trim()).filter(Boolean):[commits[0].summary];
mkdirSync('dist/api',{recursive:true});
writeFileSync('dist/api/release-build.json',JSON.stringify({sha,version,buildAt:new Date().toISOString(),changes,commits})+'\n');
console.log('Baked release identity:',sha,version);
