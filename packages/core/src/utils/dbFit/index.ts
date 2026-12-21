import type { DbFitEvents, DbFitOptions, DbFitMaybeFunction } from './types.js'
import { Bus, type InterfaceToType } from 'event-imt'
export type * from './types.js'

/**
 * 数据库适配器
 * - 支持 `using` 语法糖, 将在 `using` 块结束时自动调用 `destroy()` 方法(如果实例提前销毁则不会调用 `destroy()` 方法(避免重复销毁))
 */
export class DbFit<O extends DbFitOptions = DbFitOptions, E extends Record<string, (...args: any[]) => any> = {}> {
	private _bus: Bus<InterfaceToType<DbFitEvents<this> & E>>
	private _query: O['query']
	private _queryCount = 0
	private _isDestroyed = false
	private _borrow?: DbFit;

	/** 支持 using */
	[Symbol.dispose]() {
		if (this.isDestroyed) return
		return this.destroy(true)
	}

	/** event Bus */
	get bus(): Bus<InterfaceToType<DbFitEvents<this> & E>> {
		return this._bus
	}

	/** query 调用次数, 初始化为 0 */
	get queryCount(): number {
		if (this._borrow) {
			return this._borrow.queryCount
		}
		return this._queryCount
	}

	/** 实例是否已被销毁 */
	get isDestroyed(): boolean {
		if (this._borrow) {
			return this._borrow.isDestroyed
		}
		return this._isDestroyed
	}

	/** 借用的实例 */
	get borrow(): DbFit<any, any> | undefined {
		return this._borrow
	}

	/**
	 * 实例化适配器
	 * @param options 配置选项
	 */
	constructor(options: O) {
		if (!(typeof options === 'object' && options !== null)) {
			throw new TypeError('DbFit options must be an object')
		}

		if (typeof options.query !== 'function') {
			throw new TypeError('DbFit options.query must be a function')
		}

		if (options.borrow) {
			if (!(options.borrow instanceof DbFit)) {
				throw new TypeError('DbFit options.borrow must be an instance of DbFit')
			}
			this._borrow = options.borrow
			this._query = options.borrow.query.bind(options.borrow)
			this._bus = options.borrow.bus as unknown as Bus<InterfaceToType<DbFitEvents<this> & E>>
		} else {
			this._query = options.query
			this._bus = new Bus() as unknown as Bus<InterfaceToType<DbFitEvents<this> & E>>
		}
	}

	/**
	 * 执行操作
	 */
	async query<T = ReturnType<O['query']>>(...args: Parameters<O['query']>): Promise<T> {
		if (this._borrow) {
			return this._borrow.query(...args)
		}

		if (this._isDestroyed) {
			throw new Error('DbFit instance has been destroyed')
		}

		this._queryCount++
		const bus = this._bus as unknown as Bus<InterfaceToType<DbFitEvents<this>>>
		if (this._queryCount === 1) {
			if (bus.has('hook:firstQuery')) {
				await bus.emitTryAsync('hook:firstQuery', this, ...args)
			}
			if (bus.has('firstQuery')) {
				bus.emit('firstQuery', this, ...args)
			}
		}

		if (bus.has('hook:beforeQuery')) {
			await bus.emitTryAsync('hook:beforeQuery', this, ...args)
		}

		if (bus.has('beforeQuery')) {
			bus.emit('beforeQuery', this, ...args)
		}

		try {
			const result = await this._query(...args)
			if (bus.has('hook:afterQuery')) {
				await bus.emitTryAsync('hook:afterQuery', this, ...args)
			}
			if (bus.has('afterQuery')) {
				bus.emit('afterQuery', this, ...args)
			}
			return result
		} catch (error) {
			// sql 执行失败, 触发销毁事件, 设计原则: 销毁函数旨在清理副作用
			if (bus.has('hook:destroy')) {
				await bus.emitTryAsync('hook:destroy', this, {
					emitType: 'error',
					args,
					error
				})
			}
			if (bus.has('destroy')) {
				bus.emit('destroy', this, {
					emitType: 'error',
					args,
					error
				})
			}

			throw error
		}
	}

	/**
	 * 销毁实例
	 * - 使用 `using` 声明, 你可以不需要主动调用该方法
	 * @param emitEvent 是否触发 destroy 事件, 默认为 true
	 * @param args 传递给 destroy 事件的参数
	 */
	async destroy(emitEvent: boolean = true, ...args: any[]): Promise<boolean> {
		if (this._borrow) {
			return this._borrow.destroy(emitEvent, ...args)
		}
		if (this._isDestroyed) {
			return this._isDestroyed
		}
		this._isDestroyed = true
		const bus = this._bus as unknown as Bus<InterfaceToType<DbFitEvents<this>>>

		if (emitEvent) {
			if (bus.has('hook:destroy')) {
				await bus.emitTryAsync('hook:destroy', this, {
					emitType: 'callDestroy',
					args
				})
			}

			if (bus.has('destroy')) {
				bus.emit('destroy', this, {
					emitType: 'callDestroy',
					args
				})
			}
		}

		return this._isDestroyed
	}

	/**
	 * 提交查询
	 * @param args 传递给 destroy 和 hook:destroy 事件的参数
	 */
	async submit(...args: any[]): Promise<void> {
		if (this._borrow) {
			return this._borrow.submit(...args)
		}

		if (this._isDestroyed) {
			throw new Error('DbFit instance has been destroyed')
		}

		this._isDestroyed = true
		const bus = this._bus as unknown as Bus<InterfaceToType<DbFitEvents<this>>>

		if (bus.has('hook:destroy')) {
			await bus.emitTryAsync('hook:destroy', this, {
				emitType: 'callSubmit',
				args
			})
		}

		if (bus.has('destroy')) {
			bus.emit('destroy', this, {
				emitType: 'callSubmit',
				args
			})
		}
	}

	/**
	 * 条件分支
	 * @param condition 条件
	 * @param truthy 当条件为真时返回, 若 `truthy` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param falsy 当条件为假时返回, 若 `falsy` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `truthy` 或 `falsy` 的结果
	 */
	static ifel<T, F = '', C = any>(
		condition: C,
		truthy: DbFitMaybeFunction<T, C>,
		falsy: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		if (Boolean(condition)) {
			return typeof truthy === 'function' ? (truthy as (value: C) => T)(condition) : truthy
		}
		return typeof falsy === 'function' ? (falsy as (value: C) => F)(condition) : falsy
	}

	/**
	 * 条件分支
	 * @param condition 条件
	 * @param truthy 当条件为真时返回, 若 `truthy` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param falsy 当条件为假时返回, 若 `falsy` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `truthy` 或 `falsy` 的结果
	 */
	ifel<T, F = '', C = any>(
		condition: C,
		truthy: DbFitMaybeFunction<T, C>,
		falsy: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		return DbFit.ifel(condition, truthy, falsy)
	}

	/**
	 * 是否为 undefined 条件分支
	 * @param condition 条件
	 * @param whenVoid 当条件为 undefined 时返回, 若 `whenVoid` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param then 当条件不为 undefined 时返回, 若 `then` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `whenVoid` 或 `then` 的结果
	 */
	static ifVoid<T, F = '', C = any>(
		condition: C,
		whenVoid: DbFitMaybeFunction<T, C>,
		then: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		if (condition === void 0) {
			return typeof whenVoid === 'function' ? (whenVoid as (value: C) => T)(condition) : whenVoid
		}
		return typeof then === 'function' ? (then as (value: C) => F)(condition) : then
	}

	/**
	 * 是否为 undefined 条件分支
	 * @param condition 条件
	 * @param whenVoid 当条件为 undefined 时返回, 若 `whenVoid` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param then 当条件不为 undefined 时返回, 若 `then` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `whenVoid` 或 `then` 的结果
	 */
	ifVoid<T, F = '', C = any>(
		condition: C,
		whenVoid: DbFitMaybeFunction<T, C>,
		then: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		return DbFit.ifVoid(condition, whenVoid, then)
	}

	/**
	 * 是否不为 undefined 条件分支
	 * @param condition 条件
	 * @param whenNotVoid 当条件不为 undefined 时返回, 若 `whenNotVoid` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param then 当条件为 undefined 时返回, 若 `then` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `whenNotVoid` 或 `then` 的结果
	 */
	static ifNotVoid<T, F = '', C = any>(
		condition: C,
		whenNotVoid: DbFitMaybeFunction<T, C>,
		then: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		if (condition !== void 0) {
			return typeof whenNotVoid === 'function' ? (whenNotVoid as (value: C) => T)(condition) : whenNotVoid
		}
		return typeof then === 'function' ? (then as (value: C) => F)(condition) : then
	}

	/**
	 * 是否不为 undefined 条件分支
	 * @param condition 条件
	 * @param whenNotVoid 当条件不为 undefined 时返回, 若 `whenNotVoid` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @param then 当条件为 undefined 时返回, 若 `then` 参数为函数时, 会传入条件值作为参数, 并将结果返回
	 * @returns `whenNotVoid` 或 `then` 的结果
	 */
	ifNotVoid<T, F = '', C = any>(
		condition: C,
		whenNotVoid: DbFitMaybeFunction<T, C>,
		then: DbFitMaybeFunction<F, C> = '' as const as F
	): T | F {
		return DbFit.ifNotVoid(condition, whenNotVoid, then)
	}

	/**
	 * 错误代理, 只捕获错误, 不阻止抛出
	 * - 该方法适用于清理副作用, 如销毁实例
	 * @param self 被代理的对象
	 * @param errCallback 错误回调
	 */
	static catchErrorProxy<T extends object>(self: T, errCallback: (self: T, error: any, ...args: any[]) => void) {
		if (typeof self !== 'object' || self === null) {
			throw new TypeError('self must be an object')
		}

		if (typeof errCallback !== 'function') {
			throw new TypeError('errCallback must be a function')
		}

		return new Proxy(self, {
			get: (target, prop, receiver) => {
				try {
					const value = Reflect.get(target, prop, receiver)

					// 如果属性是函数，则包装它以捕获错误
					if (typeof value === 'function') {
						return (...args: any[]) => {
							try {
								const result = Reflect.apply(value, target, args)

								// 如果返回的是 Promise，需要捕获异步错误
								if (result && typeof result.then === 'function') {
									return result.catch((error: any) => {
										errCallback(self, error, ...args)
										throw error
									})
								}

								return result
							} catch (error) {
								// 捕获同步错误
								errCallback(self, error, ...args)
								throw error
							}
						}
					}

					return value
				} catch (error) {
					// 捕获属性访问时的错误（如方法不存在、访问被拒绝等）
					if (errCallback) {
						errCallback(self, error)
					}
					throw error
				}
			}
		})
	}
}
