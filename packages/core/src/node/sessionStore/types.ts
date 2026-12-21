export interface SessionStoreStore<T = object> {
	/** 添加数据 */
	add(id: string, value: T): Promise<T>
	/** 通过 id 获取数据 */
	get(id: string): Promise<T>
	/** 设置指定 id 的数据 */
	set(id: string, value: T): Promise<T>
	/** 删除指定 id 的数据 */
	del(id: string): Promise<T>
	/** 迭代 store */
	each(fn: (id: string, value: T) => Promise<any> | any): Promise<void | any>
	/** 获取 store 的长度 */
	length(): Promise<number>
}

export interface SessionStoreOptions<T = object> {
	/** 存储实例, 如果未传递将默认使用内存存储 */
	store?: SessionStoreStore<T>
	/** 初始化需要载入的数据 */
	load?: [string, T][]
	/**
	 * 自定义 sessionclone 方法, 默认使用 JSON.parse(JSON.stringify(data)) 克隆数据
	 * - 该方法用于会话模块的数据传递操作
	 */
	sessionclone?: (data: T) => T
}
