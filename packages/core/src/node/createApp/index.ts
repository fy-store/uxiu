import type { CreateAppMountedCtx, CreateAppConfig, CreateAppInitedCtx, CreateAppBeforeMountCtx } from './types.js'
import type { Context } from 'koa'
import http from 'http'
import { Bus } from 'event-imt'
import { readonly } from '../../utils/index.js'
import { loadPeerDependency } from '../peerDependency/index.js'
export * from './types.js'

/**
 * 默认端口
 */
export const CREATE_APP_DEFAULT_PORT = 3323

/**
 * 创建一个 koa 实例
 * @param config 配置选项
 * - 通过 ctx.bus 可监听 success/error/end 事件, success 将在路由处理完成后触发, error 将在路由处理过程中发生错误时触发, end 将在路由处理完成后触发(无论是否发生错误)
 * - 默认端口为 3323
 */
export async function createApp(config: CreateAppConfig = {}): Promise<CreateAppMountedCtx> {
	const { default: Koa } = await loadPeerDependency('koa', 'createApp', () => import('koa'))
	const opEnv = config.env === 'development' ? 'development' : 'production'
	const { keys, maxIpsCount, proxy, proxyIpHeader, subdomainOffset, env = opEnv } = config.koaOptions ?? {}
	const ctx: CreateAppMountedCtx = {
		env: opEnv,
		port: config.port ?? CREATE_APP_DEFAULT_PORT,
		app: null,
		server: null,
		koaOptions: { keys, maxIpsCount, proxy, proxyIpHeader, subdomainOffset, env },
		loggerOptions: config.loggerOptions,
		useRouterErrorDefaultAction: config.useRouterErrorDefaultAction ?? true,
		usePortErrorDefaultAction: config.usePortErrorDefaultAction ?? true
	}

	const readonlyCtx = readonly.shallowReadonly(ctx)

	if (config.beforeInit) {
		await config.beforeInit(readonlyCtx)
	}

	if (ctx.loggerOptions) {
		const { createLogger } = await import('../logger/index.js')
		ctx.logger = await createLogger(ctx.loggerOptions)
	}

	const app = new Koa({ ...ctx.koaOptions, env: ctx.env })
	app.use(async (koaCtx: Context, next) => {
		koaCtx.requestId = globalThis.crypto.randomUUID() + '-' + Date.now()
		koaCtx.pwd = process.cwd()
		koaCtx.logger = ctx.logger
		koaCtx.bus = new Bus()
		try {
			await next()
			if (koaCtx.bus.has('success')) {
				koaCtx.bus.emit('success', koaCtx)
			}
			if (koaCtx.bus.has('hook:success')) {
				await koaCtx.bus.emitTryAsync('hook:success', koaCtx)
			}
		} catch (error) {
			if (ctx.useRouterErrorDefaultAction) {
				console.error(error)
			}
			if (koaCtx.bus.has('error')) {
				koaCtx.bus.emit('error', error, koaCtx)
			}
			if (koaCtx.bus.has('hook:error')) {
				koaCtx.bus.emitTryAsync('hook:error', error, koaCtx)
			}
		} finally {
			if (koaCtx.bus.has('end')) {
				await koaCtx.bus.emitTryAsync('end', koaCtx)
			}
			if (koaCtx.bus.has('hook:end')) {
				await koaCtx.bus.emitTryAsync('hook:end', koaCtx)
			}
		}
	})
	ctx.app = app
	if (config.inited) {
		await config.inited(readonlyCtx as CreateAppInitedCtx)
	}

	const server = http.createServer(app.callback())
	ctx.server = server
	if (config.beforeMount) {
		await config.beforeMount(readonlyCtx as CreateAppBeforeMountCtx)
	}

	return new Promise<CreateAppMountedCtx>((resolve, reject) => {
		const { mountPortErrorTip = true } = config
		server.on('error', (error: any) => {
			if (ctx.usePortErrorDefaultAction) {
				// 判断端口是否被占用
				if (error?.code === 'EADDRINUSE' && mountPortErrorTip) {
					console.error(`\x1b[31m${ctx.port} 端口已被占用 !\x1B[0m`)
				}
				reject(error)
			}
			if (config.onMountError) {
				config.onMountError(error)
			}
		})

		server.listen(ctx.port, async () => {
			if (config.mounted) {
				await config.mounted(readonlyCtx)
			}
			resolve(readonlyCtx)
		})
	})
}
