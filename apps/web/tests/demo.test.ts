import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { demoMode, demoMapsEnabled, statusApiEnabled } from '../src/lib/demo';
const source=(p:string)=>readFileSync(new URL('../src/'+p,import.meta.url),'utf8');
const switches=async(env:Record<string,string>)=>{vi.resetModules();for(const [name,value] of Object.entries(env))vi.stubEnv(name,value);const demo=await import('../src/lib/demo');return [demo.inviteApiEnabled,demo.inviteReceiptEnabled,demo.inviteApplicationEnabled];};
afterEach(()=>{vi.unstubAllEnvs();});
describe('invite switches',()=>{
 const claim='PUBLIC_INVITE_API_ENABLED',receipt='PUBLIC_INVITE_RECEIPT_ENABLED',apply='PUBLIC_INVITE_APPLICATION_ENABLED',mode='PUBLIC_DEPLOYMENT_MODE';
 it('stay off in a demo build no matter what is set',async()=>{expect(await switches({[claim]:'true',[receipt]:'true',[apply]:'true'})).toEqual([false,false,false]);expect(await switches({[mode]:'demo',[claim]:'true',[receipt]:'true',[apply]:'true'})).toEqual([false,false,false]);});
 it('an existing integrated build opens nothing new',async()=>{expect(await switches({[mode]:'integrated',[claim]:'true'})).toEqual([true,false,false]);});
 it('lookups can stay open while new applications are closed, and neither touches the roster claim',async()=>{expect(await switches({[mode]:'integrated',[receipt]:'true'})).toEqual([false,true,false]);expect(await switches({[mode]:'integrated',[receipt]:'true',[apply]:'true'})).toEqual([false,true,true]);});
 it('applications never open without lookups; anything but true is off',async()=>{expect(await switches({[mode]:'integrated',[apply]:'true'})).toEqual([false,false,false]);expect(await switches({[mode]:'integrated',[receipt]:'1',[apply]:'TRUE'})).toEqual([false,false,false]);});
});
describe('Demo 01 safe defaults',()=>{
 it('defaults to static without map assets or status traffic',()=>{expect(demoMode).toBe(true);expect(demoMapsEnabled).toBe(false);expect(statusApiEnabled).toBe(false);});
 it('does not automatically invoke the status API in static mode',()=>{expect(source('scripts/server-status.ts')).toContain("typeof document !== 'undefined' && statusApiEnabled");});
 it('uses redistributable font and preserves noindex',()=>{const html=source('layouts/Layout.astro');expect(html).toContain('fonts/pixelify/PixelifySans.woff2');expect(html).not.toContain('MinecraftSeven.ttf');expect(html).toContain('noindex,nofollow');});
 it('has honest static map fallback and a useful 404 page',()=>{expect(source('components/MapChoices.astro')).toContain('/maps.html#map-release-note');expect(source('pages/404.astro')).toContain('返回首页');});
});
