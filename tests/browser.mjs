import { test as base, expect } from '@playwright/test'
import { service, connect } from './service.mjs'
export { expect }
export const test = base.extend({
  server: [async ({page},use)=>{
    const server = await service()
    try { await connect(page,server); await use(server) }
    finally { await server.close() }
  },{auto:true}]
})
