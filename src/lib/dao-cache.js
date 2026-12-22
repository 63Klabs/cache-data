/*
 * =============================================================================
 * Classes for caching application data. Uses S3 and DynamoDb.
 * -----------------------------------------------------------------------------
 *
 * 
 */

/*
 * -----------------------------------------------------------------------------
 * Object definitions
 * -----------------------------------------------------------------------------
 */

/**
 * @typedef CacheDataFormat
 * @property {Object} cache
 * @property {string} cache.body
 * @property {Object} cache.headers
 * @property {number} cache.expires
 * @property {string} cache.statusCode
 */

/*
 * -----------------------------------------------------------------------------
 */

const tools = require("./tools/index.js");

/* Lazy-loaded Powertools helpers to avoid circular dependencies */
let _powertoolsInit = null;
function _getPowertoolsInit() {
	if (_powertoolsInit === null) {
		try {
			_powertoolsInit = require("./tools/PowertoolsInit.js");
		} catch {
			_powertoolsInit = { getMetricsHelper: () => null, getActiveTracingProvider: () => null };
		}
	}
	return _powertoolsInit;
}

/* for hashing and encrypting */
const crypto = require("crypto"); // included by aws so don't need to add to package.json
const TimeUtils = require("./utils/TimeUtils.class.js");
const ReferrerMatcher = require("./utils/ReferrerMatcher.class.js");
const { runTracedOperation } = require("./utils/TracingProvider.js");

/**
 * Basic S3 read/write for cache data. Provides low-level storage operations
 * for cached data in Amazon S3. This class handles only the storage format
 * and retrieval operations - cache expiration logic and data management are
 * handled by the CacheData class.
 * 
 * Used by Cache object to write and retrieve data that is larger than what
 * we want to store in DynamoDB
 * 
 * @private
 * @example
 * // Initialize S3Cache with bucket name
 * S3Cache.init('my-cache-bucket');
 * 
 * // Write data to cache
 * const data = JSON.stringify({ body: 'content', headers: {} });
 * await S3Cache.write('cache-key-hash', data);
 * 
 * // Read data from cache
 * const cachedData = await S3Cache.read('cache-key-hash');
 */
class S3Cache {

	static #bucket = null;
	static #objPath = "cache/";

	/**
	 * Create a new S3Cache instance.
	 * Private constructor - instances should be created through static methods.
	 *
	 * @private
	 */
	constructor () {};

	/**
	 * Get the S3 bucket name configured for cache storage.
	 * Returns null if S3Cache has not been initialized.
	 * 
	 * @returns {string|null} The bucket name used for cached data, or null if not initialized
	 * @example
	 * const bucketName = S3Cache.getBucket();
	 * console.log(`Cache bucket: ${bucketName}`);
	 */
	static getBucket() {
		return this.#bucket;
	};

	/**
	 * Get the S3 object key prefix (path) used for all cache objects.
	 * This prefix is prepended to all cache object keys to organize
	 * cached data within the bucket.
	 * 
	 * @returns {string} The object key prefix for cache objects (default: "cache/")
	 * @example
	 * const cachePath = S3Cache.getPath();
	 * console.log(`Cache path prefix: ${cachePath}`); // "cache/"
	 */
	static getPath() {
		return this.#objPath;
	};

	/**
	 * Initialize the S3 bucket for storing cached data. This method must be
	 * called before any read or write operations. Can only be initialized once -
	 * subsequent calls will be ignored with a warning.
	 * 
	 * The bucket name can be provided as a parameter or via the
	 * CACHE_DATA_S3_BUCKET environment variable.
	 * 
	 * @param {string|null} [bucket=null] The bucket name for storing cached data. If null, uses CACHE_DATA_S3_BUCKET environment variable
	 * @throws {Error} If no bucket name is provided and CACHE_DATA_S3_BUCKET environment variable is not set
	 * @example
	 * // Initialize with explicit bucket name
	 * S3Cache.init('my-cache-bucket');
	 * 
	 * @example
	 * // Initialize using environment variable
	 * process.env.CACHE_DATA_S3_BUCKET = 'my-cache-bucket';
	 * S3Cache.init();
	 */
	static init(bucket = null) {
		if ( S3Cache.getBucket() === null ) {
			bucket = (bucket === null) ? process.env?.CACHE_DATA_S3_BUCKET || null : bucket;
			if (bucket === null || bucket === "") {
				tools.DebugAndLog.error("Unable to initialize S3 Bucket for Cache. No bucket name provided.");
				throw new Error("Unable to initialize S3 Cache. No bucket name provided. Please set the CACHE_DATA_S3_BUCKET environment variable or pass a bucket name to S3Cache.init().");
			} else {
				this.#bucket = bucket;
			}
		} else {
			tools.DebugAndLog.error("S3Cache already initialized. Ignoring call to S3Cache.init()");
		}
	};

	/**
	 * Get configuration information about the S3Cache instance.
	 * Returns the bucket name and object key prefix currently in use.
	 * 
	 * @returns {{bucket: string|null, path: string}} Object containing bucket name and path prefix used for cached data
	 * @example
	 * const info = S3Cache.info();
	 * console.log(`Bucket: ${info.bucket}, Path: ${info.path}`);
	 */
	static info() {
		return {
			bucket: S3Cache.getBucket(),
			path: S3Cache.getPath()
		};
	};

	/**
	 * Convert an S3 response body to a JavaScript object. Handles both Buffer
	 * and ReadableStream response types from the AWS SDK, parsing the JSON
	 * content into a usable object.
	 * 
	 * This method is used internally when reading cache data from S3 to convert
	 * the raw response body into a usable JavaScript object.
	 * 
	 * @param {Buffer|ReadableStream} s3Body The S3 response body to convert
	 * @returns {Promise<Object>} A parsed JSON object from the S3 body content
	 * @throws {SyntaxError} If the body content is not valid JSON
	 * @example
	 * const s3Response = await tools.AWS.s3.get(params);
	 * const dataObject = await S3Cache.s3BodyToObject(s3Response.Body);
	 * console.log(dataObject); // { cache: { body: '...', headers: {...} } }
	 */
	static async s3BodyToObject(s3Body) {
		let str = "";
		let obj = {};

		// check if s3Body is buffer or stream
		if (s3Body instanceof Buffer) {
			str = s3Body.toString('utf-8');
		} else {
			str = await s3Body.transformToString();
		}

		obj = JSON.parse(str); // TODO: if it is a stream, there are better JSON parse options

		return obj;
	}
	
	/**
	 * Read cached data from S3 for the given cache identifier hash.
	 * Retrieves the JSON object stored at the cache key location and parses it.
	 * Returns null if the object doesn't exist or if an error occurs during retrieval.
	 * 
	 * The cache object is stored at: {bucket}/{path}{idHash}.json
	 * 
	 * @param {string} idHash The unique identifier hash of the cached content to retrieve
	 * @returns {Promise<Object|null>} The cached data object, or null if not found or on error
	 * @example
	 * const cachedData = await S3Cache.read('abc123def456');
	 * if (cachedData) {
	 *   console.log('Cache hit:', cachedData);
	 * } else {
	 *   console.log('Cache miss or error');
	 * }
	 */
	static async read (idHash) {

		return new Promise(async (resolve) => {

			const objKey = `${S3Cache.getPath()}${idHash}.json`;
			const objFullLocation = `${S3Cache.getBucket()}/${objKey}`;
			tools.DebugAndLog.debug(`Getting object from S3: ${objFullLocation}`);

			let item = null;

			try {

				let params = {
					Bucket: S3Cache.getBucket(),
					Key: objKey,
					ResponseContentType:'application/json'
				};

				const result = await tools.AWS.s3.get(params);

				tools.DebugAndLog.debug(`Success getting object from S3 ${objFullLocation}`);

				item = await S3Cache.s3BodyToObject(result.Body);
		
				tools.DebugAndLog.debug(`Success parsing object from S3 ${objFullLocation}`);
		
				resolve(item);

			} catch (error) {
				tools.DebugAndLog.error(`Error getting object from S3 (${objFullLocation}): ${error?.message || 'Unknown error'}`, error?.stack);
				resolve(item);
			}

		});

	};

	/**
	 * Write data to the cache in S3. Stores the provided data as a JSON object
	 * at the cache key location. The data should already be in string format
	 * (typically JSON.stringify'd).
	 * 
	 * The cache object is stored at: {bucket}/{path}{idHash}.json
	 * 
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {string} data The data to write to cache (should be a JSON string)
	 * @returns {Promise<boolean>} True if write was successful, false if an error occurred
	 * @example
	 * const cacheData = JSON.stringify({ body: 'content', headers: {}, expires: 1234567890 });
	 * const success = await S3Cache.write('abc123def456', cacheData);
	 * if (success) {
	 *   console.log('Cache written successfully');
	 * }
	 */
	static async write (idHash, data) {

		const objKey = `${S3Cache.getPath()}${idHash}.json`;
		const objFullLocation = `${S3Cache.getBucket()}/${objKey}`;
		tools.DebugAndLog.debug(`Putting object to S3: ${objFullLocation}`);

		return new Promise( async (resolve) => {

			try {
				const params = {
					Bucket: S3Cache.getBucket(),
					Key: objKey,
					Body: data,
					ContentType: 'application/json'
				};

				let response = await tools.AWS.s3.put(params);

				tools.DebugAndLog.debug(`Put object to S3 ${objFullLocation}`, response);

				resolve(true);
			
			} catch (error) {
				tools.DebugAndLog.error(`Error putting object to S3. [E2] (${objFullLocation}) ${error?.message || 'Unknown error'}`, error?.stack);
				resolve(false)
			};
		});

	};
};

/**
 * Basic DynamoDB read/write for cache data. Provides low-level storage operations
 * for cached data in Amazon DynamoDB. This class handles only the storage format
 * and retrieval operations - cache expiration logic and data management are
 * handled by the CacheData class.
 * 
 * Used by Cache object to write and retrieve data in DynamoDB
 * 
 * @private
 * @example
 * // Initialize DynamoDbCache with table name
 * DynamoDbCache.init('my-cache-table');
 * 
 * // Write data to cache
 * const item = { id_hash: 'cache-key', data: {}, expires: 1234567890 };
 * await DynamoDbCache.write(item);
 * 
 * // Read data from cache
 * const cachedData = await DynamoDbCache.read('cache-key');
 */
class DynamoDbCache {

	static #table = null;

	constructor () {
	};

	/**
	 * Initialize the DynamoDB table for storing cached data. This method must be
	 * called before any read or write operations. Can only be initialized once -
	 * subsequent calls will be ignored with a warning.
	 * 
	 * The table name can be provided as a parameter or via the
	 * CACHE_DATA_DYNAMO_DB_TABLE environment variable.
	 * 
	 * @param {string|null} [table=null] The table name to store cached data. If null, uses CACHE_DATA_DYNAMO_DB_TABLE environment variable
	 * @throws {Error} If no table name is provided and CACHE_DATA_DYNAMO_DB_TABLE environment variable is not set
	 * @example
	 * // Initialize with explicit table name
	 * DynamoDbCache.init('my-cache-table');
	 * 
	 * @example
	 * // Initialize using environment variable
	 * process.env.CACHE_DATA_DYNAMO_DB_TABLE = 'my-cache-table';
	 * DynamoDbCache.init();
	 */
	static init(table = null) {
		if ( this.#table === null ) {
			table = (table === null || table === "") ? process.env?.CACHE_DATA_DYNAMO_DB_TABLE || null : table;
			if (table === null || table === "") {
				tools.DebugAndLog.error("Unable to initialize DynamoDbCache. No table name provided.");
				throw new Error("Unable to initialize DynamoDbCache. No table name provided. Please set the CACHE_DATA_DYNAMO_DB_TABLE environment variable or pass a table name to DynamoDbCache.init().");
			} else {
				this.#table = table;
			}
		} else {
			tools.DebugAndLog.error("DynamoDbCache already initialized. Ignoring call to DynamoDbCache.init()");
		}
	};

	/**
	 * Get configuration information about the DynamoDbCache instance.
	 * Returns the table name currently in use for cache storage.
	 * 
	 * @returns {string|null} The DynamoDB table name, or null if not initialized
	 * @example
	 * const tableName = DynamoDbCache.info();
	 * console.log(`Cache table: ${tableName}`);
	 */
	static info() {
		return this.#table;
	};

	/**
	 * Read cached data from DynamoDB for the given cache identifier hash.
	 * Retrieves the cache record using the id_hash as the primary key.
	 * Returns an empty object if the record doesn't exist or if an error occurs.
	 * 
	 * The query uses ProjectionExpression to retrieve only the necessary fields:
	 * id_hash, data, and expires.
	 * 
	 * @param {string} idHash The unique identifier hash of the cached content to retrieve
	 * @returns {Promise<Object>} The DynamoDB query result containing the Item property with cached data, or empty object on error
	 * @example
	 * const result = await DynamoDbCache.read('abc123def456');
	 * if (result.Item) {
	 *   console.log('Cache hit:', result.Item);
	 * } else {
	 *   console.log('Cache miss or error');
	 * }
	 */
	static async read (idHash) {

		return new Promise(async (resolve) => {

			tools.DebugAndLog.debug(`Getting record from DynamoDb for id_hash: ${idHash}`)
			let result = {};
			
			// https://www.fernandomc.com/posts/eight-examples-of-fetching-data-from-dynamodb-with-node/
			try {
				let params = {
					TableName: this.#table,
					Key: {
						"id_hash": idHash
					},
					ExpressionAttributeNames: {
						"#expires": "expires",
						"#data": "data"
					},
					ProjectionExpression: "id_hash, #data, #expires"
				};
			
				result = await tools.AWS.dynamo.get(params);

				tools.DebugAndLog.debug(`Query success from DynamoDb for id_hash: ${idHash}`);

			} catch (error) {
				tools.DebugAndLog.error(`Unable to perform DynamoDb query. (${idHash}) ${error?.message || 'Unknown error'}`, error?.stack);
			} finally {
				resolve(result);
			}

		});

	};

	/**
	 * Write data to the cache in DynamoDB. Stores the provided item object
	 * as a record in the DynamoDB table. The item must contain an id_hash
	 * property which serves as the primary key.
	 * 
	 * @param {Object} item The cache item object to write to DynamoDB. Must include id_hash property
	 * @param {string} item.id_hash The unique identifier hash for the cache entry (primary key)
	 * @param {Object} item.data The cached data object
	 * @param {number} item.expires The expiration timestamp in seconds
	 * @param {number} item.purge_ts The timestamp when the expired entry should be purged
	 * @returns {Promise<boolean>} True if write was successful, false if an error occurred
	 * @example
	 * const item = {
	 *   id_hash: 'abc123def456',
	 *   data: { body: 'content', headers: {} },
	 *   expires: 1234567890,
	 *   purge_ts: 1234654290
	 * };
	 * const success = await DynamoDbCache.write(item);
	 * if (success) {
	 *   console.log('Cache written successfully');
	 * }
	 */
	static async write (item) {

		return new Promise( async (resolve) => {

			try {
				
				tools.DebugAndLog.debug(`Putting record to DynamoDb for id_hash: ${item.id_hash}`)

				let params = { 
					Item: item,
					TableName: this.#table
				};

				let response = await tools.AWS.dynamo.put(params);

				tools.DebugAndLog.debug(`Write to DynamoDb for id_hash: ${item.id_hash}`, response);

				resolve(true);
			
			} catch (error) {
				tools.DebugAndLog.error(`Write to DynamoDb failed for id_hash: ${item.id_hash} ${error?.message || 'Unknown error'}`, error?.stack);
				resolve(false)
			}
		});

	};

};

/**
 * Manages cached data stored in DynamoDB and S3. CacheData is a static class
 * that handles expiration calculations, data encryption/decryption, and
 * coordinates storage between DynamoDB (for small items) and S3 (for large items).
 * 
 * This class is used internally by the publicly exposed Cache class and should
 * not be used directly. Use the CacheableDataAccess to access data for
 * application-level caching.
 * 
 * Key responsibilities:
 * - Expiration and purge timestamps for stored entries. Interval boundaries and
 *   the interval timezone are handled by TimeUtils, through Cache.nextIntervalInSeconds()
 * - Data encryption for private/sensitive content
 * - Automatic routing between DynamoDB and S3 based on size
 * - ETag and Last-Modified header generation
 * 
 * @private
 * @example
 * // Initialize CacheData (typically done through Cache.init())
 * CacheData.init({
 *   dynamoDbTable: 'my-cache-table',
 *   s3Bucket: 'my-cache-bucket',
 *   secureDataKey: Buffer.from('...'),
 *   secureDataAlgorithm: 'aes-256-cbc'
 * });
 * 
 * // Read from cache
 * const cacheData = await CacheData.read('cache-key-hash', expiresTimestamp);
 * 
 * // Write to cache
 * await CacheData.write('cache-key-hash', now, body, headers, host, path, expires, statusCode, true);
 */
class CacheData {

	static PRIVATE = "private";
	static PUBLIC = "public";

	static PLAIN_ENCODING = "utf8";
	static CRYPT_ENCODING = "hex";

	static #secureDataAlgorithm = null;
	static #secureDataKey = null;
	static #dynamoDbMaxCacheSize_kb = 10;
	static #purgeExpiredCacheEntriesAfterXHours = 24;

	constructor() {
	};

	/**
	 * Initialize CacheData with configuration parameters. This method must be called
	 * before any cache operations. It initializes both DynamoDbCache and S3Cache,
	 * sets up encryption parameters, and configures cache behavior settings.
	 * 
	 * Configuration can be provided via parameters or environment variables.
	 * 
	 * @param {Object} parameters Configuration object
	 * @param {string} [parameters.dynamoDbTable] DynamoDB table name (or use CACHE_DATA_DYNAMO_DB_TABLE env var)
	 * @param {string} [parameters.s3Bucket] S3 bucket name (or use CACHE_DATA_S3_BUCKET env var)
	 * @param {string} [parameters.secureDataAlgorithm='aes-256-cbc'] Encryption algorithm (or use CACHE_DATA_SECURE_DATA_ALGORITHM env var)
	 * @param {string|Buffer|tools.Secret|tools.CachedSsmParameter|tools.CachedSecret} parameters.secureDataKey Encryption key (required, no env var for security)
	 * @param {number} [parameters.DynamoDbMaxCacheSize_kb=10] Max size in KB for DynamoDB storage (or use CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB env var)
	 * @param {number} [parameters.purgeExpiredCacheEntriesAfterXHours=24] Hours after expiration to purge entries (or use CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS env var)
	 * @throws {Error} If secureDataKey is not provided
	 * @throws {Error} If DynamoDbMaxCacheSize_kb is not a positive integer
	 * @throws {Error} If purgeExpiredCacheEntriesAfterXHours is not a positive integer
	 * @example
	 * CacheData.init({
	 *   dynamoDbTable: 'my-cache-table',
	 *   s3Bucket: 'my-cache-bucket',
	 *   secureDataKey: Buffer.from('my-32-byte-key-here', 'hex'),
	 *   secureDataAlgorithm: 'aes-256-cbc',
	 *   DynamoDbMaxCacheSize_kb: 10,
	 *   purgeExpiredCacheEntriesAfterXHours: 24
	 * });
	 */
	static init(parameters) {

		// if we don't have the key set, we don't have anything set
		if ( this.#secureDataKey === null ) {

			// Throw error if no secureData key
			if ( !("secureDataKey" in parameters) || parameters.secureDataKey === null ) {
				tools.DebugAndLog.error("CacheData.init() requires a secureDataKey parameter.");
				throw new Error("CacheData.init() requires a secureDataKey parameter.");
			}

			// let DynamoDbCache and S3Cache know where to store the data, let them handle the Env variables
			DynamoDbCache.init(parameters?.dynamoDbTable || null);
			S3Cache.init(parameters?.s3Bucket || null);

			// secureDataKey can be a string, Buffer, or CachedParameterSecret
			this.#secureDataKey = parameters.secureDataKey;

			// set other values based on parameters or environment variables
			this.#secureDataAlgorithm = parameters.secureDataAlgorithm || process.env.CACHE_DATA_SECURE_DATA_ALGORITHM || "aes-256-cbc";

			// CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB
			if ("DynamoDbMaxCacheSize_kb" in parameters ) { 
				if (!Number.isInteger(parameters.DynamoDbMaxCacheSize_kb) || parameters.DynamoDbMaxCacheSize_kb <= 0) throw new Error("DynamoDbMaxCacheSize_kb must be a positive integer");
				this.#dynamoDbMaxCacheSize_kb = parameters.DynamoDbMaxCacheSize_kb; 
			} else if (process.env.CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB) { 
				let val = parseInt(process.env.CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB);
				if (isNaN(val) || val <= 0) throw new Error("CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB must be a positive integer");
				this.#dynamoDbMaxCacheSize_kb = val; 
			} else {
				this.#dynamoDbMaxCacheSize_kb = 10; // default to 10KB
			}
			// CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS
			if ("purgeExpiredCacheEntriesAfterXHours" in parameters ) { 
				if (!Number.isInteger(parameters.purgeExpiredCacheEntriesAfterXHours) || parameters.purgeExpiredCacheEntriesAfterXHours <= 0) throw new Error("purgeExpiredCacheEntriesAfterXHours must be a positive integer");
				this.#purgeExpiredCacheEntriesAfterXHours = parameters.purgeExpiredCacheEntriesAfterXHours; 
			} else if (process.env.CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS) { 
				let val = parseInt(process.env.CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS);
				if (isNaN(val) || val <= 0) throw new Error("CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS must be a positive integer");
				this.#purgeExpiredCacheEntriesAfterXHours = val; 
			} else {
				this.#purgeExpiredCacheEntriesAfterXHours = 24; // default to 24 hours
			}

		} else {
			tools.DebugAndLog.warn("CacheData already initialized. Ignoring call to CacheData.init()");
		}

	};

	/**
	 * Refresh runtime environment variables and cached secrets. This method can be
	 * called during execution to update values that may have changed since init().
	 * 
	 * Calling prime() without await can help get runtime refreshes started in the
	 * background. You can safely call prime() again with await just before you need
	 * the refreshed values to ensure completion.
	 * 
	 * @returns {Promise<boolean>} True if priming was successful, false if an error occurred
	 * @example
	 * // Start priming in background
	 * CacheData.prime();
	 * 
	 * // Later, ensure priming is complete before using
	 * await CacheData.prime();
	 * const data = await CacheData.read(idHash, expires);
	 */
	static async prime() {
		return new Promise(async (resolve) => {
			try {
				let primeTasks = [];

				if (CacheData.getSecureDataKeyType() === 'CachedParameterSecret') {
					primeTasks.push( this.#secureDataKey.prime());
				}

				await Promise.all(primeTasks);

				resolve(true);
			} catch (error) {
				tools.DebugAndLog.error(`CacheData.prime() failed ${error?.message || 'Unknown error'}`, error?.stack);
				resolve(false);
			}
		});
	}

	/**
	 * Get comprehensive information about the cache configuration settings.
	 * Returns an object containing all configuration parameters including
	 * DynamoDB table, S3 bucket, encryption settings, size limits, and the
	 * interval timezone settings.
	 * 
	 * The timezone fields are read from TimeUtils, which Cache.init() initializes
	 * before CacheData.init(), so they're reported in both cache modes:
	 * - timeZoneForInterval: the active timezone, as given rather than in Intl's
	 *   canonical form. "Etc/UTC" before Cache.init() and when none is configured
	 * - offsetInMinutes: its UTC offset at the time info() is called, local time
	 *   minus UTC. Positive east of UTC and negative west: America/Chicago is -360
	 *   during CST and -300 during CDT
	 * - tzDataVersion: the version of the IANA time zone data in the Node.js
	 *   runtime (process.versions.tz) that offsets follow, or null if the runtime
	 *   doesn't report one
	 * 
	 * Note: The secureDataKey is masked for security and shows only the key type.
	 * 
	 * @returns {{dynamoDbTable: string, s3Bucket: Object, secureDataAlgorithm: string, secureDataKey: string, DynamoDbMaxCacheSize_kb: number, purgeExpiredCacheEntriesAfterXHours: number, timeZoneForInterval: string, offsetInMinutes: number, tzDataVersion: string|null}} Configuration information object
	 * @example
	 * const info = CacheData.info();
	 * console.log(`Cache table: ${info.dynamoDbTable}`);
	 * console.log(`Max DynamoDB size: ${info.DynamoDbMaxCacheSize_kb} KB`);
	 * console.log(`Timezone: ${info.timeZoneForInterval}, UTC offset now: ${info.offsetInMinutes} minutes`);
	 * console.log(`tz data: ${info.tzDataVersion}`); // e.g. "2026a", or null
	 */
	static info() {

		return {
			dynamoDbTable: DynamoDbCache.info(),
			s3Bucket: S3Cache.info(),
			secureDataAlgorithm: this.#secureDataAlgorithm,
			secureDataKey: `************** [${CacheData.getSecureDataKeyType()}]`,
			DynamoDbMaxCacheSize_kb: this.#dynamoDbMaxCacheSize_kb,
			purgeExpiredCacheEntriesAfterXHours: this.#purgeExpiredCacheEntriesAfterXHours,
			timeZoneForInterval: TimeUtils.getTimeZone(),
			offsetInMinutes: TimeUtils.getOffsetInMinutes(),
			tzDataVersion: TimeUtils.getTzDataVersion()
		};

	};

	/**
	 * Format cache data into the standard CacheDataFormat structure.
	 * Creates a cache object with the specified expiration, body, headers, and status code.
	 * 
	 * @param {number|null} [expires=null] Expiration timestamp in seconds
	 * @param {string|null} [body=null] The cached content body
	 * @param {Object|null} [headers=null] HTTP headers object
	 * @param {string|null} [statusCode=null] HTTP status code
	 * @returns {CacheDataFormat} Formatted cache object with cache property containing body, headers, expires, and statusCode
	 * @example
	 * const cacheData = CacheData.format(1234567890, '{"data":"value"}', {'content-type':'application/json'}, '200');
	 * console.log(cacheData.cache.body); // '{"data":"value"}'
	 * console.log(cacheData.cache.expires); // 1234567890
	 */
	static format(expires = null, body = null, headers = null, statusCode = null) {
		return { "cache": { body: body, headers: headers, expires: expires, statusCode: statusCode } };
	};

	/**
	 * Internal method to process cached data retrieved from storage. Handles
	 * S3 pointer resolution, decryption of private data, and formatting of
	 * the cache response.
	 * 
	 * If the cached item is stored in S3 (indicated by objInS3 flag), this method
	 * fetches the full data from S3. For private/encrypted data, it performs
	 * decryption before returning.
	 * 
	 * @private
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {Object} item The cache item object from DynamoDB
	 * @param {number} syncedNow Timestamp to use for immediate expiration on errors
	 * @param {number} syncedLater Default expiration timestamp to use if cache is not found
	 * @returns {Promise<{body: string|null, headers: Object|null, expires: number, statusCode: string|null}>} Processed cache data
	 * @example
	 * // Called internally by CacheData.read()
	 * const now = Math.floor(Date.now() / 1000);
	 * const later = now + 300;
	 * const processed = await CacheData._process(idHash, item, now, later);
	 */
	static async _process(idHash, item, syncedNow, syncedLater) {
		
		try {
				
			// Is this a pointer to data in S3?
			if ("data" in item && "info" in item.data && "objInS3" in item.data.info && item.data.info.objInS3 === true) {
				tools.DebugAndLog.debug(`Item is in S3. Fetching... (${idHash})`);
				item = await S3Cache.read(idHash); // The data is stored in S3 so get it
				tools.DebugAndLog.debug(`Item returned from S3 replaces pointer to S3 (${idHash})`, item);
				// NOTE: if this fails and returns null it will be handled as any item === null which is to say that body will be null
			}
			
			let body = null;
			let headers = null;
			let expires = syncedLater;
			let statusCode = null;

			if (item !== null) {
				tools.DebugAndLog.debug(`Process data from cache (${idHash})`);
				body = item.data.body; // set the cached body data (this is what we will be the body of the response)

				headers = item.data.headers;
				expires = item.expires;
				statusCode = item.data.statusCode;
				
				// if the body is encrypted (because classification is private) decrypt it
				if ( item.data.info.classification === CacheData.PRIVATE ) {
					try {
						tools.DebugAndLog.debug(`Policy for (${idHash}) data is classified as PRIVATE. Decrypting body...`);
						await CacheData.prime();
						body = this._decrypt(body);
					} catch (error) {
						// Decryption failed
						body = null;
						expires = syncedNow;
						headers = null;
						statusCode = "500";
						tools.DebugAndLog.error(`Unable to decrypt cache. Ignoring it. (${idHash}) ${error?.message || 'Unknown error'}`, error?.stack);
					}
				}               
			}

			return { body: body, headers: headers, expires: expires, statusCode: statusCode };
		} catch (error) {
			tools.DebugAndLog.error(`Error getting data from cache. (${idHash}) ${error?.message || 'Unknown error'}`, error?.stack);
			return { body: null, expires: syncedNow, headers: null, statusCode: "500" };
		}
			
	};

	/**
	 * Read cached data from storage (DynamoDB and potentially S3). Retrieves the
	 * cache entry for the given ID hash, handles decryption if needed, and returns
	 * the formatted cache data.
	 * 
	 * If the cached item is stored in S3 (indicated by objInS3 flag), this method
	 * automatically fetches it from S3. Handles both public and private (encrypted)
	 * cache entries.
	 * 
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {number} syncedLater Default expiration timestamp to use if cache is not found
	 * @returns {Promise<CacheDataFormat>} Formatted cache data with body, headers, expires, and statusCode
	 * @example
	 * const expiresDefault = Math.floor(Date.now() / 1000) + 300; // 5 minutes from now
	 * const cacheData = await CacheData.read('abc123def456', expiresDefault);
	 * if (cacheData.cache.body) {
	 *   console.log('Cache hit:', cacheData.cache.body);
	 * } else {
	 *   console.log('Cache miss');
	 * }
	 */
	static async read(idHash, syncedLater) {

		return new Promise(async (resolve) => {

			let cache = this.format(syncedLater);
			const startTime = Date.now();

			let provider = null;
			try {
				provider = _getPowertoolsInit().getActiveTracingProvider();
			} catch {
				// Instrumentation errors never interrupt cache operations
			}
			await runTracedOperation(provider, "cache-read", async (subsegment) => {
				try {
					const result = await DynamoDbCache.read(idHash);

					/* if we have a cached object, provide it for evaluation */
					/* NOTE: AWS-SDK seems to provide a hidden Item that is undefined? toString and stringify doesn't show it, 
					but "Item" in result will be true. So we will do extensive testing to make compatible with both v2 and v3 */
					if ( "Item" in result && typeof result.Item !== "undefined" && result.Item !== null ) { 
						// hand the item over for processing
						const cachedCopy = await this._process(idHash, result.Item);
						cache = this.format(cachedCopy.expires, cachedCopy.body, cachedCopy.headers, cachedCopy.statusCode);
						tools.DebugAndLog.debug(`Cached Item Processed: ${idHash}`);
					} else {
						tools.DebugAndLog.debug(`No cache found for ${idHash}`);
					}

				} catch (error) {
					// Record error on subsegment if available
					try {
						if (provider && subsegment) {
							provider.addError(error, subsegment);
						}
					} catch {
						// Instrumentation errors never interrupt cache operations
					}
					tools.DebugAndLog.error(`CacheData.read(${idHash}) failed ${error?.message || 'Unknown error'}`, error?.stack);
				} finally {
					// Record metrics
					try {
						const durationMs = Date.now() - startTime;
						const metricsHelper = _getPowertoolsInit().getMetricsHelper();
						if (metricsHelper && metricsHelper.isActive) {
							const isHit = cache.cache.body !== null;
							if (isHit) {
								metricsHelper.recordCacheHit(durationMs);
							} else {
								metricsHelper.recordCacheMiss(durationMs);
							}
						}
					} catch {
						// Metrics errors never interrupt cache operations
					}
				};
			});
			resolve(cache);
			
		});
	};

	/**
	 * Write data to cache storage (DynamoDB and potentially S3). Handles encryption
	 * for private data, generates ETags and headers, and automatically routes large
	 * items to S3 while keeping a pointer in DynamoDB.
	 * 
	 * Items larger than DynamoDbMaxCacheSize_kb are stored in S3 with a reference
	 * in DynamoDB. Smaller items are stored entirely in DynamoDB for faster access.
	 * 
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {number} syncedNow Current timestamp in seconds
	 * @param {string} body The content body to cache
	 * @param {Object} headers HTTP headers object
	 * @param {string} host Host identifier for logging
	 * @param {string} path Path identifier for logging
	 * @param {number} expires Expiration timestamp in seconds
	 * @param {string|number} statusCode HTTP status code
	 * @param {boolean} [encrypt=true] Whether to encrypt the body (true for private, false for public)
	 * @returns {Promise<CacheDataFormat>} Formatted cache data that was written
	 * @example
	 * const now = Math.floor(Date.now() / 1000);
	 * const expires = now + 3600; // 1 hour from now
	 * const body = JSON.stringify({ data: 'value' });
	 * const headers = { 'content-type': 'application/json' };
	 * 
	 * const cacheData = await CacheData.write(
	 *   'abc123def456',
	 *   now,
	 *   body,
	 *   headers,
	 *   'api.example.com',
	 *   '/api/data',
	 *   expires,
	 *   '200',
	 *   true
	 * );
	 */
	static async write (idHash, syncedNow, body, headers, host, path, expires, statusCode, encrypt = true) {

		let cacheData = null;
	
		return new Promise(async (resolve) => {

			const taskList = [];
			const startTime = Date.now();

			let provider = null;
			try {
				provider = _getPowertoolsInit().getActiveTracingProvider();
			} catch {
				// Instrumentation errors never interrupt cache operations
			}
			await runTracedOperation(provider, "cache-write", async (subsegment) => {
				try {
					tools.DebugAndLog.debug(`Updating Cache for ${idHash} now:${syncedNow} | host:${host} | path:${path} | expires:${expires} | statusCode:${statusCode} | encrypt:${encrypt} ... `);

					if( isNaN(expires) || expires < syncedNow ) {
						expires = syncedNow + 300;
					}

					// lowercase all headers
					headers = CacheData.lowerCaseKeys(headers);

					// set etag
					if ( !("etag" in headers) ) {
						headers.etag = CacheData.generateEtag(idHash, body);
					}

					// set last modified
					if ( !("last-modified" in headers) ) {
						headers['last-modified'] = TimeUtils.generateInternetFormattedDate(syncedNow);
					}

					// set expires in header
					if ( !("expires" in headers) ) {
						headers['expires'] = TimeUtils.generateInternetFormattedDate(expires);
					}
		
					cacheData = CacheData.format(expires, body, headers, statusCode);

					const bodySize_kb = this.calculateKBytes(body);
					let bodyToStore = body;

					// if the endpoint policy is classified as private, encrypt
					if ( encrypt ) {
						tools.DebugAndLog.debug(`Policy for (${idHash}) data is classified as PRIVATE. Encrypting body...`);
						bodyToStore = this._encrypt(body);
					}

					// create the (preliminary) cache record
					let item = {
						id_hash: idHash,
						expires: expires,
						purge_ts: (syncedNow + (this.#purgeExpiredCacheEntriesAfterXHours * 3600)),
						data: { 
							info: { 
								expires: headers.expires,
								host: host,
								path: path,
								classification: (encrypt ? CacheData.PRIVATE : CacheData.PUBLIC),
								size_kb: bodySize_kb,
								objInS3: false
							},
							headers: headers,
							body: bodyToStore,
							statusCode: statusCode
						}
					};

					/*
					DynamoDb has a limit of 400KB per item so we want to make sure
					the Item does not take up that much space. Also, we want 
					DynamoDb to run efficiently so it is best to only store smaller 
					items there and move larger items into S3.

					Any items larger than the max size we set will be stored over 
					in S3.

					What is the max size? It can be set in the Lambda Environment
					Variables and discovering the proper balance will take some trials.
					We don't want to constantly be calling S3, but we also don't want
					to make DynamoDb too heavy either.

					(In summary: Max Item size in DynamoDb is 400KB, and storing too many large
					items can have a performance impact. However constantly calling
					S3 also will have a performance impact.)
					*/

					// do the size check
					if (bodySize_kb > this.#dynamoDbMaxCacheSize_kb) {
						// over max size limit set in Lambda Environment Variables
						taskList.push(S3Cache.write(idHash, JSON.stringify(item) )); // ADD_PROMISE_COLLECTION_HERE
						// update the Item we will pass to DynamoDb
						let preview = (typeof item.data.body === "string") ? item.data.body.slice(0,100)+"..." : "[---ENCRYPTED---]";
						item.data.body = "ID: "+idHash+" PREVIEW: "+preview;
						item.data.info.objInS3 = true; 
					}
				
					taskList.push(DynamoDbCache.write(item)); // ADD_PROMISE_COLLECTION_HERE

				} catch (error) {
					// Record error on subsegment if available
					try {
						if (provider && subsegment) {
							provider.addError(error, subsegment);
						}
					} catch {
						// Instrumentation errors never interrupt cache operations
					}
					tools.DebugAndLog.error(`CacheData.write for ${idHash} FAILED now:${syncedNow} | host:${host} | path:${path} | expires:${expires} | statusCode:${statusCode} | encrypt:${encrypt} failed. ${error?.message || 'Unknown error'}`, error?.stack);
					cacheData = CacheData.format(0);
				} finally {
					await Promise.all(taskList);
					// Record write latency metric
					try {
						const durationMs = Date.now() - startTime;
						const metricsHelper = _getPowertoolsInit().getMetricsHelper();
						if (metricsHelper && metricsHelper.isActive) {
							metricsHelper.recordCacheWrite(durationMs);
						}
					} catch {
						// Metrics errors never interrupt cache operations
					}
				}
			});
			resolve(cacheData); // ADD_PROMISE_COLLECTION_HERE
		});
		

	};

	/* 
	***********************************************************************
	Encryption Functions
	-----------------------------------------------------------------------
	
	Encrypt and Decrypt data classified as private
	
	Even though we can set up DynamoDB to encrypt data when at rest, we
	don't want data classified as private to be viewed or exported from the
	AWS console

	-----------------------------------------------------------------------
	
	Adapted from
	https://codeforgeek.com/encrypt-and-decrypt-data-in-node-js/
	
	and
	https://nodejs.org/api/crypto.html

	************************************************************************
	*/

	/**
	 * Get the type of the secure data key being used for encryption.
	 * Returns a string indicating whether the key is a Buffer, string, or
	 * CachedParameterSecret object.
	 * 
	 * @returns {string} One of: 'buffer', 'string', or 'CachedParameterSecret'
	 * @example
	 * const keyType = CacheData.getSecureDataKeyType();
	 * console.log(`Encryption key type: ${keyType}`);
	 */
	static getSecureDataKeyType() {
		// look at type of parameters.secureDataKey as it can be a string, Buffer, or object.
		let dataKeyType = typeof this.#secureDataKey;
		if ( Buffer.isBuffer(this.#secureDataKey)) { dataKeyType = 'buffer'; }
		if ( dataKeyType === 'object' && this.#secureDataKey instanceof tools.CachedParameterSecret ) { dataKeyType = 'CachedParameterSecret'; }
		return dataKeyType;
	}

	/**
	 * Obtain the secure data key as a Buffer for encryption/decryption operations.
	 * Handles different key storage formats (Buffer, string, CachedParameterSecret)
	 * and converts them to a Buffer in the format specified by CRYPT_ENCODING.
	 * 
	 * @returns {Buffer|null} The encryption key as a Buffer, or null if key cannot be retrieved
	 * @example
	 * const keyBuffer = CacheData.getSecureDataKey();
	 * if (keyBuffer) {
	 *   // Use keyBuffer for encryption/decryption
	 * }
	 */
	static getSecureDataKey() {

		let buff = null;

		try {

			// The secureDataKey can be stored several different ways
			switch (CacheData.getSecureDataKeyType()) {
				case 'buffer':
					buff = this.#secureDataKey;
					break;
				case 'string':
					buff = Buffer.from(this.#secureDataKey, this.CRYPT_ENCODING);
					break;
				case 'CachedParameterSecret':
					// it may be null
					const key = this.#secureDataKey.sync_getValue();
					buff = ( key === null ) ? null : Buffer.from( key, this.CRYPT_ENCODING);
					break;
				default:
					break;
			}

		} catch (error) {
			tools.DebugAndLog.error(`CacheData.getSecureDataKey() failed ${error?.message || 'Unknown error'}`, error?.stack);
		}

		return buff;

	};

	/**
	 * Internal method to encrypt data classified as private. Uses the configured
	 * encryption algorithm and secure data key to encrypt the provided text.
	 * 
	 * This method generates a random initialization vector (IV) for each encryption
	 * operation to ensure unique ciphertext even for identical plaintext. The IV
	 * is returned along with the encrypted data.
	 * 
	 * Note: null values are substituted with "{{{null}}}" before encryption to
	 * handle the edge case of null data.
	 * 
	 * @private
	 * @param {string|null} text Data to encrypt
	 * @returns {{iv: string, encryptedData: string}} Object containing the IV and encrypted data, both as hex strings
	 * @example
	 * // Called internally by CacheData.write()
	 * const encrypted = CacheData._encrypt('sensitive data');
	 * console.log(encrypted); // { iv: 'abc123...', encryptedData: 'def456...' }
	 */
	static _encrypt (text) {

		const dataKey = this.getSecureDataKey();

		tools.DebugAndLog.debug(`Encrypting cache using ${this.#secureDataAlgorithm} with secureDataKey [${CacheData.getSecureDataKeyType()}]  ... `);

		// can't encrypt null, so we'll substitute (and in _decrypt() reverse the sub)
		if (text === null) { text = "{{{null}}}"; }

		let iv = crypto.randomBytes(16);
		let cipher = crypto.createCipheriv(this.#secureDataAlgorithm, Buffer.from(dataKey), iv);

		let encrypted = cipher.update(text, this.PLAIN_ENCODING, this.CRYPT_ENCODING);
		encrypted += cipher.final(this.CRYPT_ENCODING);

		return { iv: iv.toString(this.CRYPT_ENCODING), encryptedData: encrypted };
	};
	
	/**
	 * Internal method to decrypt data classified as private. Uses the configured
	 * encryption algorithm and secure data key to decrypt the provided encrypted data.
	 * 
	 * This method requires both the initialization vector (IV) and the encrypted data
	 * that were produced by the _encrypt() method. It reverses the encryption process
	 * to recover the original plaintext.
	 * 
	 * Note: The special value "{{{null}}}" is converted back to null after decryption
	 * to handle the edge case of null data.
	 * 
	 * @private
	 * @param {{iv: string, encryptedData: string, plainEncoding?: string, cryptEncoding?: string}} data Object containing encrypted data and IV
	 * @param {string} data.iv The initialization vector as a hex string
	 * @param {string} data.encryptedData The encrypted data as a hex string
	 * @param {string} [data.plainEncoding] Optional plain text encoding (defaults to PLAIN_ENCODING)
	 * @param {string} [data.cryptEncoding] Optional cipher text encoding (defaults to CRYPT_ENCODING)
	 * @returns {string|null} Decrypted data as plaintext, or null if original data was null
	 * @example
	 * // Called internally by CacheData._process()
	 * const decrypted = CacheData._decrypt({ iv: 'abc123...', encryptedData: 'def456...' });
	 * console.log(decrypted); // 'sensitive data'
	 */
	static _decrypt (data) {
		
		const dataKey = this.getSecureDataKey();

		tools.DebugAndLog.debug(`Decrypting cache using ${this.#secureDataAlgorithm} with secureDataKey [${CacheData.getSecureDataKeyType()}]  ... `);

		let plainEncoding = ("plainEncoding" in data) ? data.plainEncoding : this.PLAIN_ENCODING;
		let cryptEncoding = ("cryptEncoding" in data) ? data.cryptEncoding : this.CRYPT_ENCODING;

		let iv = Buffer.from(data.iv, cryptEncoding);
		let decipher = crypto.createDecipheriv(this.#secureDataAlgorithm, Buffer.from(dataKey), iv);

		let decrypted = decipher.update(data.encryptedData, cryptEncoding, plainEncoding);
		decrypted += decipher.final(plainEncoding);

		// reverse the substitute for null that _encrypt() used
		if ( decrypted === "{{{null}}}") { decrypted = null; }

		return decrypted;
	};

	// utility functions
	/**
	 * Generate an ETag hash for cache validation. Creates a unique hash by combining
	 * the cache ID hash with the content. This is used for HTTP ETag headers to
	 * enable conditional requests and cache validation.
	 * 
	 * The ETag is a 10-character SHA-1 hash slice, which is sufficient for cache
	 * validation at a specific endpoint without needing global uniqueness.
	 * 
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {string} content The content body to include in the ETag calculation
	 * @returns {string} A 10-character ETag hash
	 * @example
	 * const etag = CacheData.generateEtag('abc123', '{"data":"value"}');
	 * console.log(`ETag: ${etag}`); // e.g., "a1b2c3d4e5"
	 */
	static generateEtag (idHash, content) {
		const hasher = crypto.createHash('sha1');
		hasher.update(idHash+content);
		return hasher.digest('hex').slice(0, 10); // we'll only take 10 characters
		// again, we aren't comparing the hash to the rest of the world
	};

	/**
	 * Convert all keys in an object to lowercase. Useful for normalizing HTTP headers
	 * or other key-value pairs for case-insensitive comparison.
	 * 
	 * Note: If lowercasing keys causes a collision (e.g., "Content-Type" and "content-type"),
	 * one value will overwrite the other.
	 * 
	 * @param {Object} objectWithKeys Object whose keys should be lowercased
	 * @returns {Object} New object with all keys converted to lowercase
	 * @example
	 * const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' };
	 * const normalized = CacheData.lowerCaseKeys(headers);
	 * console.log(normalized); // { 'content-type': 'application/json', 'cache-control': 'no-cache' }
	 */
	static lowerCaseKeys (objectWithKeys) {
		let objectWithLowerCaseKeys = {};
		if ( objectWithKeys !== null && objectWithKeys !== undefined && typeof objectWithKeys === 'object' ) {
			let keys = Object.keys(objectWithKeys); 
			// move each value from objectWithKeys to objectWithLowerCaseKeys
			keys.forEach( function( k ) { 
				objectWithLowerCaseKeys[k.toLowerCase()] = objectWithKeys[k]; 
			});
		}
		return objectWithLowerCaseKeys;
	}

	/**
	 * Calculate the size of a string in kilobytes. Uses Buffer.byteLength() to
	 * determine the byte size based on the specified character encoding, then
	 * converts to KB (bytes / 1024).
	 * 
	 * The result is rounded to 3 decimal places for precision (0.001 KB = 1 byte).
	 * 
	 * @param {string} aString The string to measure
	 * @param {string} [encode='utf8'] Character encoding to use for byte calculation
	 * @returns {number} String size in kilobytes, rounded to 3 decimal places
	 * @example
	 * const text = 'Hello, World!';
	 * const sizeKB = CacheData.calculateKBytes(text);
	 * console.log(`Size: ${sizeKB} KB`);
	 * 
	 * @example
	 * const largeText = 'x'.repeat(10000);
	 * const sizeKB = CacheData.calculateKBytes(largeText);
	 * console.log(`Size: ${sizeKB} KB`); // ~9.766 KB
	 */
	static calculateKBytes ( aString, encode = CacheData.PLAIN_ENCODING ) {
		let kbytes = 0;		
	
		if ( aString !== null ) {
			//https://www.jacklmoore.com/notes/rounding-in-javascript/

			kbytes = Number(Math.round((Buffer.byteLength(aString, encode) / 1024)+'e3')+'e-3');  ; // size in KB (rounded to 3 decimals)
			// 3 decimals is good as 1 byte = .0009KB (rounded to .001) and 5bytes = .0048KB (rounded to .005)
			// Otherwise .0009KB would be rounded to .00 and .0048 rounded to .00			
		}

		return kbytes;
	};

};

/**
 * The Cache object handles the settings for the cache system and is only
 * accessed by the application during init.
 * 
 * Reading of the cache is done through CacheableDataAccess.getData()
 * 
 * Before using the Cache, it must be initialized. 
 * 
 * Many settings can be set through Environment variables or by
 * passing parameters to Cache.init():
 * 
 * Cache.init({parameters});
 * 
 * @example
 * // Initialize the cache system
 * Cache.init({
 *   dynamoDbTable: 'my-cache-table',
 *   s3Bucket: 'my-cache-bucket',
 *   idHashAlgorithm: 'sha256'
 * });
 * 
 */
class Cache {

	static PUBLIC = CacheData.PUBLIC;
	static PRIVATE = CacheData.PRIVATE;

	static CRYPT_ENCODING = CacheData.CRYPT_ENCODING;
	static PLAIN_ENCODING = CacheData.PLAIN_ENCODING;

	static STATUS_NO_CACHE = "original";
	static STATUS_EXPIRED = "original:cache-expired";
	static STATUS_CACHE_SAME = "cache:original-same-as-cache";
	static STATUS_CACHE_IN_MEM = "cache:memory";
	static STATUS_CACHE = "cache";
	static STATUS_CACHE_ERROR = "error:cache"
	static STATUS_ORIGINAL_NOT_MODIFIED = "cache:original-not-modified";
	static STATUS_ORIGINAL_ERROR = "error:original";
	static STATUS_FORCED = "original:cache-update-forced";

	static #idHashAlgorithm = null;
	static #sharedCacheId = null;
	static #useInMemoryCache = false;
	static #inMemoryCache = null;
	static #inMemoryOnly = false;
	static #hasWarnedMissingClientRequest = false; // one warning per module instance

	#syncedNowTimestampInSeconds = 0; // consistent time base for calculations
	#syncedLaterTimestampInSeconds = 0; // default expiration if not adjusted
	#idHash = "";
	#status = null;
	#errorCode = 0;
	#store = null;

	#overrideOriginHeaderExpiration = false;
	#defaultExpirationInSeconds = 60;
	#defaultExpirationExtensionOnErrorInSeconds = 3600;
	#expirationIsOnInterval = false;
	#headersToRetain = [];

	#hostId = "notset";
	#pathId = "notset";
	#encrypt = true;

	/**
	 * Create a new Cache object
	 * @param {object} connection An object that contains data location and connection details. Typically a connection object. It may be of any format with any keys as long as they can uniquely identify this cashed object from others
	 * @param {object} cacheProfile An object with some or all of the available parameter settings listed above.
	 * @param {boolean} cacheProfile.overrideOriginHeaderExpiration Will we ignore and replace the expires header from origin or will we create our own? Defalue: false
	 * @param {number} cacheProfile.defaultExpirationInSeconds In seconds, how long is the default expiration? Default: 60 (60 seconds)
	 * @param {number} cacheProfile.defaultExpirationExtensionOnErrorInSeconds In seconds, if there is an error, how long until the error expires from cache? Default: 3600 (5 minutes)
	 * @param {boolean} cacheProfile.expirationIsOnInterval Does the cache expires timer reset on first request, or is the expires set to the clock? (ex. every 10 seconds, every hour, etc) Default: false
	 * @param {Array|string} cacheProfile.headersToRetain Array or comma deliminated string of header keys to keep from the original source to cache and pass to client. Note that there are certain headers such as content type that are always retained. Default: [] (none)
	 * @param {string} cacheProfile.hostId Used for logging. Does not need to be a valid internet host. Any identifier is valid. Default: "notset"
	 * @param {string} cacheProfile.pathId Used for logging. Does not need to be a valid internet path. Should not contain sensitive information. For example, /record/user/488322 should just be /record/user/ to denote a user record was accessed. Default: "notset"
	 * @param {boolean} cacheProfile.encrypt When at rest is the data encrypted? This also corresponds to "public" (encrypted: false) or "private" (encrypted: true) in the cache-control header. Default: true
	 */
	constructor(connection, cacheProfile = null) {

		// set cacheProfile first - these come from files and fields, so we need to cast them
		if (cacheProfile !== null) {

			// There is some documentation and template code that uses different names for these cacheProfile - offda - sorry - chadkluck 2023-08-04
			// https://github.com/chadkluck/npm-chadkluck-cache-data/issues/71
			if ( "expiresIsOnInterval" in cacheProfile ) { this.#expirationIsOnInterval = Cache.bool(cacheProfile.expiresIsOnInterval); } // we'll accept this for backwards compatibility - chadkluck 2023-08-05
			if ( "expirationIsOnInterval" in cacheProfile ) { this.#expirationIsOnInterval = Cache.bool(cacheProfile.expirationIsOnInterval); }

			if ( "defaultExpiresInSeconds" in cacheProfile ) { this.#defaultExpirationInSeconds = parseInt(cacheProfile.defaultExpiresInSeconds, 10); } // we'll accept this for backwards compatibility - chadkluck 2023-08-05
			if ( "defaultExpirationInSeconds" in cacheProfile ) { this.#defaultExpirationInSeconds = parseInt(cacheProfile.defaultExpirationInSeconds, 10); }

			// Host and Path can be confusing as these aren't actually used in the cache, but are used for logging - chadkluck 2023-08-05
			if ( "host" in cacheProfile ) { this.#hostId = cacheProfile.host; } // we'll accept host for backwards compatibility - chadkluck 2023-08-05
			if ( "hostId" in cacheProfile ) { this.#hostId = cacheProfile.hostId; } // changed from host to hostId chadkluck 2023-08-05
			if ( "path" in cacheProfile ) { this.#pathId = cacheProfile.path; } // we'll accept path for backwards compatibility - chadkluck 2023-08-05
			if ( "pathId" in cacheProfile ) { this.#pathId = cacheProfile.pathId; } // changed from path to pathId chadkluck 2023-08-05

			// Documentation uses a better term of Override rather than ignore - chadkluck 2023-08-05
			if ( "ignoreOriginHeaderExpires" in cacheProfile ) { this.#overrideOriginHeaderExpiration = Cache.bool(cacheProfile.ignoreOriginHeaderExpires); } // we'll accept this for backwards compatibility - chadkluck 2023-08-05
			if ( "ignoreOriginHeaderExpiration" in cacheProfile ) { this.#overrideOriginHeaderExpiration = Cache.bool(cacheProfile.ignoreOriginHeaderExpiration); } // we'll accept this for backwards compatibility - chadkluck 2023-08-05
			if ( "overrideOriginHeaderExpiration" in cacheProfile ) { this.#overrideOriginHeaderExpiration = Cache.bool(cacheProfile.overrideOriginHeaderExpiration); }
			
			// We are using expiration rather than expires - chadkluck 2023-08-05
			if ( "defaultExpiresExtensionOnErrorInSeconds" in cacheProfile ) { this.#defaultExpirationExtensionOnErrorInSeconds = parseInt(cacheProfile.defaultExpiresExtensionOnErrorInSeconds, 10); }
			if ( "defaultExpirationExtensionOnErrorInSeconds" in cacheProfile ) { this.#defaultExpirationExtensionOnErrorInSeconds = parseInt(cacheProfile.defaultExpirationExtensionOnErrorInSeconds, 10); }

			// set cacheProfile using the accepted property names
			if ( "headersToRetain" in cacheProfile ) { this.#headersToRetain = this.#parseHeadersToRetain(cacheProfile.headersToRetain); }
			if ( "encrypt" in cacheProfile ) { this.#encrypt = Cache.bool(cacheProfile.encrypt); }

		}
		
		// now set cache info
		this.#idHash = Cache.generateIdHash(connection);
		this.#syncedNowTimestampInSeconds = TimeUtils.convertTimestampFromMilliToSeconds(Date.now());
		this.#syncedLaterTimestampInSeconds = this.#syncedNowTimestampInSeconds + this.#defaultExpirationInSeconds; // now + default cache time
	};

	/**
	 * Initialize all data common to all Cache objects. 
	 * Needs to be used at the application boot, 
	 * NOT per request or after new Cache().
	 * Environment variables can be used to set the S3 bucket, DynamoDb location, etc.
	 * Use Cache.info() to check init values.
	 * 
	 * The timezone for interval-based expiration (timeZoneForInterval) is resolved
	 * and validated first, before any other setting is applied, and it applies in
	 * in-memory-only mode too. If it's invalid, the error is logged with
	 * DebugAndLog.error and rethrown before anything else is assigned, so a
	 * corrected call to Cache.init() still succeeds.
	 * 
	 * Sample param object:
	 * @example
	 * cache.Cache.init({
	 *		dynamoDbTable: process.env.CACHE_DATA_DYNAMO_DB_TABLE,
	 *		s3Bucket: process.env.CACHE_DATA_S3_BUCKET,
	 *		secureDataAlgorithm: process.env.CACHE_DATA_SECURE_DATA_ALGORITHM,
	 *		secureDataKey: Buffer.from(params.app.crypt_secureDataKey, cache.Cache.CRYPT_ENCODING),
	 *		idHashAlgorithm: process.env.CACHE_DATA_ID_HASH_ALGORITHM, // sha1, sha256, sha512, etc.
	 *		DynamoDbMaxCacheSize_kb: parseInt(process.env.CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB, 10),
	 *		purgeExpiredCacheEntriesAfterXHours: parseInt(process.env.CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS, 10),
	 * 		timeZoneForInterval: process.env.CACHE_DATA_TIME_ZONE_FOR_INTERVAL // IANA time zone for interval-based expiration, such as "America/Chicago". Falls back to "Etc/UTC" when unset. List: https://en.wikipedia.org/wiki/List_of_tz_database_time_zones
	 *	});
	 * 
	 * @param {Object} parameters
	 * @param {string} parameters.dynamoDbTable Can also be set with environment variable CACHE_DATA_DYNAMO_DB_TABLE
	 * @param {string} parameters.s3Bucket Can also be set with environment variable CACHE_DATA_S3_BUCKET
	 * @param {string} parameters.secureDataAlgorithm Can also be set with environment variable CACHE_DATA_SECURE_DATA_ALGORITHM
	 * @param {string|Buffer|tools.Secret|tools.CachedSsmParameter|tools.CachedSecret} parameters.secureDataKey Must be passed, will not accept an environment variable for security reasons.
	 * @param {number} parameters.DynamoDbMaxCacheSize_kb Can also be set with environment variable CACHE_DATA_DYNAMO_DB_MAX_CACHE_SIZE_KB
	 * @param {number} parameters.purgeExpiredCacheEntriesAfterXHours Can also be set with environment variable CACHE_DATA_PURGE_EXPIRED_CACHE_ENTRIES_AFTER_X_HRS
	 * @param {string} [parameters.timeZoneForInterval] Timezone that interval-based expiration aligns to: an IANA time zone name such as "America/Chicago", or a fixed offset such as "+05:30".
	 *   Any name Intl.DateTimeFormat accepts is valid, case-insensitively. Surrounding whitespace is trimmed, and Cache.info() reports the name as given rather than in Intl's canonical form ("Etc/UTC", not "UTC").
	 *   Resolution: the parameter, then the CACHE_DATA_TIME_ZONE_FOR_INTERVAL environment variable, then "Etc/UTC". undefined, null, "", and whitespace-only values count as not provided at both levels and fall through to the next one.
	 *   The environment variable is used only when the parameter isn't provided, so an invalid environment variable can't fail a valid parameter.
	 * @throws {Error} If parameters is not an object or is null
	 * @throws {Error} If parameters.timeZoneForInterval is provided and isn't a string: `Invalid timezone of type <type>. Expected an IANA time zone name such as "America/Chicago" or "Etc/UTC".`
	 * @throws {Error} If Intl.DateTimeFormat rejects the resolved timezone: `Invalid timezone "<name>". Expected an IANA time zone name such as "America/Chicago" or "Etc/UTC".`, or `Invalid timezone "<name>" from CACHE_DATA_TIME_ZONE_FOR_INTERVAL. Expected ...` when the environment variable supplied the name. The error's cause is the RangeError Intl threw
	 */
	static init(parameters) {
		// check if parameters is an object
		if ( typeof parameters !== 'object' || parameters === null ) {
			tools.DebugAndLog.error("Cache.init() parameters must be an object");
			throw new Error("Cache.init() parameters must be an object");
		}

		// Timezone first: an invalid value must fail init before any state is assigned (Q2, Q4)
		try {
			TimeUtils.init({ timezone: parameters.timeZoneForInterval });
		} catch (error) {
			tools.DebugAndLog.error(`Cache.init() failed: ${error?.message || "Unknown error"}`, error?.stack);
			throw error;
		}

		// if parameters are set, use them, otherwise check for environment variables
		this.#idHashAlgorithm = parameters.idHashAlgorithm || process.env.CACHE_DATA_ID_HASH_ALGORITHM || "RSA-SHA256";
		// Note: the former useToolsHash / CACHE_DATA_USE_TOOLS_HASH switch has been removed (Task 6).
		// These are now silently ignored (no read, no throw); hashing always uses the single path.
		
		// Initialize in-memory cache feature flag
		this.#useInMemoryCache = Cache.bool(parameters.useInMemoryCache) || 
			Cache.bool(process.env.CACHE_USE_IN_MEMORY) || 
			false;

		// Resolve inMemoryOnly: parameter (priority 1) → env var (priority 2) → false
		const inMemoryOnly = Cache.bool(parameters.inMemoryOnly) || 
			Cache.bool(process.env.CACHE_IN_MEMORY_ONLY) || 
			false;

		// Guard clause: In-memory only mode skips CacheData.init() entirely
		if (inMemoryOnly) {
			this.#inMemoryOnly = true;
			this.#useInMemoryCache = true;
			const InMemoryCache = require('./utils/InMemoryCache.js');
			this.#inMemoryCache = new InMemoryCache({
				maxEntries: parameters.inMemoryCacheMaxEntries,
				entriesPerGB: parameters.inMemoryCacheEntriesPerGB,
				defaultMaxEntries: parameters.inMemoryCacheDefaultMaxEntries
			});
			tools.DebugAndLog.debug("In-memory only cache mode activated. No DynamoDB/S3 persistence.");
			return;
		}
		
		// Initialize InMemoryCache if enabled
		if (this.#useInMemoryCache) {
			const InMemoryCache = require('./utils/InMemoryCache.js');
			this.#inMemoryCache = new InMemoryCache({
				maxEntries: parameters.inMemoryCacheMaxEntries,
				entriesPerGB: parameters.inMemoryCacheEntriesPerGB,
				defaultMaxEntries: parameters.inMemoryCacheDefaultMaxEntries
			});
			tools.DebugAndLog.debug('In-memory cache initialized');
		}

		// Resolve sharedCacheId: parameter → CACHE_SHARED_ID env var → null (use default)
		if ("sharedCacheId" in parameters && parameters.sharedCacheId !== null && parameters.sharedCacheId !== undefined) {
			if (typeof parameters.sharedCacheId !== "string") {
				throw new Error("Cache.init() sharedCacheId must be a string, null, or undefined");
			}
			this.#sharedCacheId = parameters.sharedCacheId;
		} else if (process.env.CACHE_SHARED_ID !== undefined) {
			this.#sharedCacheId = process.env.CACHE_SHARED_ID;
		}

		// Let CacheData handle the rest of the initialization
		CacheData.init(parameters);
	};

	/**
	 * Get comprehensive configuration information about the Cache system.
	 * Returns an object containing all configuration parameters including
	 * the ID hash algorithm, DynamoDB table, S3 bucket, encryption settings,
	 * size limits, timezone information, and in-memory cache status.
	 * 
	 * This method combines Cache-specific settings with CacheData configuration
	 * to provide a complete view of the cache system configuration.
	 * 
	 * The `saltSource` field reports how the id-hash salt was resolved, mirroring the
	 * two-tier salt logic in `generateIdHash`: `"sharedCacheId"` when a shared cache id
	 * is set, `"AWS_LAMBDA_FUNCTION_NAME"` when it falls back to the Lambda function name,
	 * or `"none"` when neither is available. It is a provenance label for diagnosing
	 * shared-cache key behavior, not the salt value itself.
	 * 
	 * The timezone fields describe interval-based expiration, in both cache modes:
	 * - `timeZoneForInterval` is the timezone set by Cache.init(), as given rather
	 *   than in Intl's canonical form. It's `"Etc/UTC"` before Cache.init() and
	 *   when no timezone is configured
	 * - `offsetInMinutes` is that timezone's UTC offset at the time info() is
	 *   called, in minutes, local time minus UTC: positive east of UTC and negative
	 *   west. America/Chicago is -360 during CST and -300 during CDT
	 * - `tzDataVersion` is the version of the IANA time zone data in the Node.js
	 *   runtime (`process.versions.tz`), which offsets and interval boundaries
	 *   follow, or null if the runtime doesn't report one
	 * 
	 * @returns {{
	 * 		idHashAlgorithm: string,
	 * 		dynamoDbTable: string, 
	 * 		s3Bucket: string,
	 * 		secureDataAlgorithm: string,
	 * 		secureDataKey: string,
	 * 		DynamoDbMaxCacheSize_kb: number,
	 * 		purgeExpiredCacheEntriesAfterXHours: number,
	 * 		timeZoneForInterval: string,
	 * 		offsetInMinutes: number,
	 * 		tzDataVersion: string|null,
	 * 		saltSource: string,
	 * 		useInMemoryCache: boolean,
	 * 		inMemoryOnly: boolean,
	 * 		inMemoryCache?: Object
	 * }} Configuration information object
	 * @example
	 * const info = Cache.info();
	 * console.log(`Hash algorithm: ${info.idHashAlgorithm}`);
	 * console.log(`DynamoDB table: ${info.dynamoDbTable}`);
	 * console.log(`S3 bucket: ${info.s3Bucket.bucket}`);
	 * console.log(`In-memory cache enabled: ${info.useInMemoryCache}`);
	 * console.log(`Interval timezone: ${info.timeZoneForInterval}, UTC offset now: ${info.offsetInMinutes} minutes`);
	 * console.log(`tz data: ${info.tzDataVersion}`); // e.g. "2026a", or null
	 */
	static info() {
		const info = Object.assign({ idHashAlgorithm: this.#idHashAlgorithm }, CacheData.info()); // merge into 1 object
		
		// Add shared cache id info
		info.sharedCacheId = this.#sharedCacheId;

		// Add salt provenance label mirroring the two-tier salt resolution in generateIdHash.
		// This is a provenance label only, never the salt bytes beyond what sharedCacheId already surfaces.
		info.saltSource = this.#sharedCacheId !== null ? "sharedCacheId" : (process.env?.AWS_LAMBDA_FUNCTION_NAME ? "AWS_LAMBDA_FUNCTION_NAME" : "none");

		// Add in-memory cache info
		info.inMemoryOnly = this.#inMemoryOnly;
		info.useInMemoryCache = this.#useInMemoryCache;
		if (this.#useInMemoryCache && this.#inMemoryCache !== null) {
			info.inMemoryCache = this.#inMemoryCache.info();
		}
		
		return info;
	};

	/**
	 * Test the interval calculation functionality by computing next intervals
	 * for various durations. This method is useful for debugging and verifying
	 * that interval-based cache expiration is working correctly with the
	 * configured timezone.
	 * 
	 * Returns an object containing the current cache configuration and test
	 * results showing the next interval boundary for various durations from
	 * 15 seconds to 120 hours (5 days).
	 * 
	 * - `info` is Cache.info(), including `timeZoneForInterval`, its current
	 *   `offsetInMinutes`, and `tzDataVersion`, the version of the Node.js
	 *   runtime's time zone data that the boundaries follow
	 * - `tests.start` is the current time, rounded up to the whole second
	 * - The other `tests` keys, `sec_15` through `hrs_120`, each hold a Date: the
	 *   boundary Cache.nextIntervalInSeconds() returns for that interval from
	 *   `start`. Each boundary B satisfies start <= B < start + interval
	 * 
	 * @returns {{info: Object, tests: Object.<string, Date>}} Object containing cache info and test results with next interval timestamps
	 * @example
	 * const testResults = Cache.testInterval();
	 * console.log('Timezone:', testResults.info.timeZoneForInterval, 'tz data:', testResults.info.tzDataVersion);
	 * console.log('Current time:', testResults.tests.start);
	 * console.log('Next 15-second interval:', testResults.tests.sec_15);
	 * console.log('Next hourly interval:', testResults.tests.min_60);
	 * console.log('Next daily interval:', testResults.tests.hrs_24);
	 */
	static testInterval () {
		let ts = TimeUtils.convertTimestampFromMilliToSeconds(Date.now());
		return { 
			"info": Cache.info(),
			"tests": {
				"start":  (new Date( TimeUtils.convertTimestampFromSecondsToMilli(ts))),
				"sec_15": (new Date(Cache.nextIntervalInSeconds(15, ts)*1000)),
				"sec_30": (new Date(Cache.nextIntervalInSeconds(30, ts)*1000)),
				"sec_60": (new Date(Cache.nextIntervalInSeconds(60, ts)*1000)),
				"min_05": (new Date(Cache.nextIntervalInSeconds(5*60, ts)*1000)),
				"min_10": (new Date(Cache.nextIntervalInSeconds(10*60, ts)*1000)),
				"min_15": (new Date(Cache.nextIntervalInSeconds(15*60, ts)*1000)),
				"min_30": (new Date(Cache.nextIntervalInSeconds(30*60, ts)*1000)),
				"min_60": (new Date(Cache.nextIntervalInSeconds(60*60, ts)*1000)),
				"hrs_02": (new Date(Cache.nextIntervalInSeconds(2*60*60, ts)*1000)),
				"hrs_03": (new Date(Cache.nextIntervalInSeconds(3*60*60, ts)*1000)),
				"hrs_04": (new Date(Cache.nextIntervalInSeconds(4*60*60, ts)*1000)),
				"hrs_05": (new Date(Cache.nextIntervalInSeconds(5*60*60, ts)*1000)),
				"hrs_06": (new Date(Cache.nextIntervalInSeconds(6*60*60, ts)*1000)),
				"hrs_08": (new Date(Cache.nextIntervalInSeconds(8*60*60, ts)*1000)),
				"hrs_12": (new Date(Cache.nextIntervalInSeconds(12*60*60, ts)*1000)),
				"hrs_24": (new Date(Cache.nextIntervalInSeconds(24*60*60, ts)*1000)),
				"hrs_48": (new Date(Cache.nextIntervalInSeconds(48*60*60, ts)*1000)),
				"hrs_72": (new Date(Cache.nextIntervalInSeconds(72*60*60, ts)*1000)),
				"hrs_96": (new Date(Cache.nextIntervalInSeconds(96*60*60, ts)*1000)),
				"hrs_120": (new Date(Cache.nextIntervalInSeconds(120*60*60, ts)*1000))
			}
		};
	};

	/**
	 * Convert a value to boolean with strict handling for string values.
	 * 
	 * JavaScript's Boolean() function treats any non-empty string as true, including
	 * the string "false". This method provides strict boolean conversion where:
	 * - The string "true" (case-insensitive) returns true
	 * - The string "1" returns true
	 * - The number 1 returns true
	 * - The boolean true returns true
	 * - All other values return false (including "false", "0", "no", whitespace, empty strings, null, undefined)
	 * 
	 * This is useful when dealing with environment variables, JSON data, query parameters,
	 * or configuration strings where only explicit "true" or "1" should enable a feature.
	 * 
	 * @param {*} value A value to convert to boolean
	 * @returns {boolean} True only if value is explicitly truthy ("true", "1", 1, or true), false otherwise
	 * @example
	 * Cache.bool(true);      // true
	 * Cache.bool(false);     // false
	 * Cache.bool("true");    // true
	 * Cache.bool("TRUE");    // true (case-insensitive)
	 * Cache.bool("1");       // true
	 * Cache.bool(1);         // true
	 * Cache.bool("false");   // false
	 * Cache.bool("0");       // false
	 * Cache.bool("no");      // false
	 * Cache.bool(" ");       // false (whitespace)
	 * Cache.bool("  ");      // false (whitespace)
	 * Cache.bool(0);         // false
	 * Cache.bool(null);      // false
	 * Cache.bool(undefined); // false
	 * Cache.bool("");        // false
	 */
	static bool (value) {

		// >! Handle strings with strict true/false logic
		// >! Only "true" and "1" are considered truthy strings
		if ( typeof value === 'string') { 
			value = value.trim().toLowerCase();
			return value === 'true' || value === '1';
		}

		// >! For non-strings, use standard Boolean conversion
		// >! This handles: true, 1, objects, arrays
		// >! And returns false for: false, 0, null, undefined, NaN
		return Boolean(value);
	};

	/**
	 * Validate that a header value is suitable for HTTP header assignment.
	 * Returns true if the value is a non-empty string (except "undefined") or number, false otherwise.
	 * 
	 * This method is used internally to validate header values before assignment
	 * to prevent undefined, null, or invalid types from being used in HTTP headers.
	 * The string "undefined" is explicitly rejected because it causes HTTP errors
	 * when used as a header value.
	 * 
	 * @param {*} value The value to validate
	 * @returns {boolean} True if value is valid for HTTP header, false otherwise
	 * @private
	 * @example
	 * Cache._isValidHeaderValue('text');        // true
	 * Cache._isValidHeaderValue(123);           // true
	 * Cache._isValidHeaderValue('');            // false
	 * Cache._isValidHeaderValue('undefined');   // false (string "undefined" is invalid)
	 * Cache._isValidHeaderValue(null);          // false
	 * Cache._isValidHeaderValue(undefined);     // false
	 * Cache._isValidHeaderValue(NaN);           // false
	 * Cache._isValidHeaderValue(true);          // false
	 * Cache._isValidHeaderValue({});            // false
	 * Cache._isValidHeaderValue([]);            // false
	 */
	static _isValidHeaderValue(value) {
		if (value === null || value === undefined) {
			return false;
		}
		const type = typeof value;
		if (type === 'string') {
			// Filter out empty strings and the string "undefined"
			return value.length > 0 && value !== 'undefined';
		}
		if (type === 'number') {
			return !isNaN(value);
		}
		return false;
	}
	
	/**
	 * Generate an ETag hash for cache validation. Creates a unique hash by combining
	 * the cache ID hash with the content body. This is used for HTTP ETag headers to
	 * enable conditional requests and cache validation.
	 * 
	 * This is a convenience wrapper around CacheData.generateEtag().
	 * 
	 * @param {string} idHash The unique identifier hash for the cache entry
	 * @param {string} content The content body to include in the ETag calculation
	 * @returns {string} A 10-character ETag hash
	 * @example
	 * const etag = Cache.generateEtag('abc123', '{"data":"value"}');
	 * console.log(`ETag: ${etag}`); // e.g., "a1b2c3d4e5"
	 */
	static generateEtag(idHash, content) {
		return CacheData.generateEtag(idHash, content);
	};

	/**
	 * Convert all keys in an object to lowercase. Useful for normalizing HTTP headers
	 * or other key-value pairs for case-insensitive comparison.
	 * 
	 * This is a convenience wrapper around CacheData.lowerCaseKeys().
	 * 
	 * Note: If lowercasing keys causes a collision (e.g., "Content-Type" and "content-type"),
	 * one value will overwrite the other.
	 * 
	 * @param {Object} objectWithKeys Object whose keys should be lowercased
	 * @returns {Object} New object with all keys converted to lowercase
	 * @example
	 * const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' };
	 * const normalized = Cache.lowerCaseKeys(headers);
	 * console.log(normalized); // { 'content-type': 'application/json', 'cache-control': 'no-cache' }
	 */
	static lowerCaseKeys(objectWithKeys) {
		return CacheData.lowerCaseKeys(objectWithKeys);
	};

	/**
	 * Generate an internet-formatted date string for use in HTTP headers.
	 * Converts a Unix timestamp to the standard HTTP date format, always in GMT,
	 * as used in the last-modified and expires headers the cache writes.
	 * 
	 * The result is `new Date(ms).toUTCString()`, where `ms` is the timestamp
	 * converted from seconds, or the timestamp itself when inMilliseconds is true.
	 * A timestamp in seconds of 0 formats the current time. In milliseconds, 0 is
	 * the Unix epoch. The result doesn't depend on timeZoneForInterval, and the
	 * method works before Cache.init().
	 * 
	 * Example output: "Wed, 28 Jul 2021 12:24:11 GMT"
	 * 
	 * @param {number} timestamp Unix timestamp (in seconds by default, or milliseconds if inMilliseconds is true). In seconds, 0 means the current time
	 * @param {boolean} [inMilliseconds=false] Set to true if timestamp is in milliseconds
	 * @returns {string} Internet-formatted date string (e.g., "Wed, 28 Jul 2021 12:24:11 GMT"), or "Invalid Date" for a timestamp outside the range Date supports
	 * @example
	 * const dateStr = Cache.generateInternetFormattedDate(1627475051);
	 * console.log(dateStr); // "Wed, 28 Jul 2021 12:24:11 GMT"
	 * 
	 * @example
	 * const dateStr = Cache.generateInternetFormattedDate(1627475051000, true);
	 * console.log(dateStr); // "Wed, 28 Jul 2021 12:24:11 GMT"
	 * 
	 * @example
	 * // A timestamp in seconds of 0 formats the current time
	 * const lastModified = Cache.generateInternetFormattedDate(0);
	 */
	static generateInternetFormattedDate(timestamp, inMilliseconds = false) {
		return TimeUtils.generateInternetFormattedDate(timestamp, inMilliseconds);
	};

	/**
	 * Creates a reproducible hash of an object, array, or string for use as a
	 * cache-key identifier. Hashing is performed by the internal `DataHasher`
	 * (via `tools.hashThisData`), which recursively deep-hashes the input.
	 *
	 * Hashing semantics:
	 * - Object property order is insignificant: keys are sorted before hashing,
	 *   so `{host: "example.com", path: "/api"}` hashes the same as
	 *   `{path: "/api", host: "example.com"}`, at every nesting depth.
	 * - Array element order IS significant: `["apple","orange"]` hashes
	 *   differently from `["orange","apple"]`, at every nesting depth. If the
	 *   order of an array's elements should not matter, join or sort the array
	 *   before passing it in.
	 * - The hash is deterministic for a given algorithm (set in the Cache
	 *   constructor via `idHashAlgorithm`) and salt.
	 *
	 * A two-tier salt is applied so that cache keys are scoped to this
	 * deployment. The salt resolves to `sharedCacheId` when configured,
	 * otherwise to `AWS_LAMBDA_FUNCTION_NAME` (empty string if unset), and is
	 * passed to the hasher via `options.salt`. `sharedCacheId` itself defaults
	 * from the `CACHE_SHARED_ID` environment variable during `Cache.init()`.
	 *
	 * You can also pass in a string such as "MYID-03-88493" if your id is not
	 * request based.
	 *
	 * You can pass in an object containing the parts of a request represented as
	 * objects. As an example, `CacheableDataAccess.getData()` combines the three
	 * inputs passed to it — `data`, `connection`, and `cachePolicy` — into a
	 * single object for `Cache()` to hash:
	 * `{ data: data, connection: connection, cachePolicy: cachePolicy }`. Every
	 * `connection` field except `connection.options` participates, and the full
	 * `cachePolicy` (including its behavioral fields) participates, so drift in
	 * any single field produces a different id. Passing an array of objects such
	 * as `[ data, connection, cachePolicy ]` also works.
	 *
	 * The input must be JSON-serializable. Values that do not survive
	 * `JSON.stringify` (functions, symbols) are dropped; `bigint` and
	 * `undefined` are normalized to string forms. Circular references throw.
	 *
	 * @param {Object|Array|string} idObject Object, Array, or string to hash. Object may contain a single value with a text string, or complex http request broken down into parts
	 * @returns {string} A hex-encoded hash representing the object (Algorithm used is set in Cache object constructor)
	 * @example
	 * // Hash a simple object
	 * const connection = { host: 'api.example.com', path: '/users' };
	 * const hash = Cache.generateIdHash(connection);
	 * console.log(hash); // "a1b2c3d4e5f6..."
	 * 
	 * @example
	 * // Hash a complex request object. CacheableDataAccess.getData() builds this
	 * // shape internally: { data, connection, cachePolicy }.
	 * const requestObj = {
	 *   data: { type: 'user', id: '123' },
	 *   connection: { host: 'api.example.com', path: '/data' },
	 *   cachePolicy: { profile: 'default', defaultExpirationInSeconds: 300 }
	 * };
	 * const hash = Cache.generateIdHash(requestObj);
	 * 
	 * @example
	 * // Hash a simple string ID
	 * const hash = Cache.generateIdHash('MYID-03-88493');
	 */
	static generateIdHash(idObject) {

		// Helper function to remove functions from an object
		const removeFunctions = (obj) => {
			const newObj = {};
			for (const [key, value] of Object.entries(obj)) {
				if (typeof value === 'function') {
					continue; // skip functions
				}
				if (typeof value === 'object' && value !== null) {
					newObj[key] = removeFunctions(value); // recursively handle nested objects
				} else {
					newObj[key] = value;
				}
			}
			return newObj;
		};
	
		// Create clean object without functions first
		const cleanObject = removeFunctions(idObject);
		
		// Now safe to use structuredClone - deep clone idObject so we don't change the original
		const clonedIdObject = structuredClone(cleanObject);
			
		// resolve salt: sharedCacheId (if configured) takes priority over AWS_LAMBDA_FUNCTION_NAME
		const salt = this.#sharedCacheId !== null ? this.#sharedCacheId : (process.env?.AWS_LAMBDA_FUNCTION_NAME || "");

		// remove connection.options from clonedIdObject
		if ( clonedIdObject.connection?.options ) { delete clonedIdObject.connection.options; }

		// Hash via the single built-in path (DataHasher, through tools.hashThisData).
		// Salt is passed as an option rather than injected as a property.
		return tools.hashThisData(this.#idHashAlgorithm, clonedIdObject, { salt });

	};

	/**
	 * Converts an array to a string using a join. However, it is fluid in case
	 * we might also be passed an id that is already a string.
	 * @param {Array|string} identifierArrayOrString An array we wish to join together as an id. (also could be a string which we won't touch)
	 * @param {string} glue The glue or delimiter to place between the array elements once it is in string form
	 * @returns {string} The array in string form delimited by the glue.
	 * @example
	 * // Join array elements with default delimiter
	 * const id = Cache.multipartId(['user', '123', 'profile']);
	 * console.log(id); // "user-123-profile"
	 * 
	 * @example
	 * // Use custom delimiter
	 * const id = Cache.multipartId(['api', 'v2', 'users'], '/');
	 * console.log(id); // "api/v2/users"
	 * 
	 * @example
	 * // Pass a string (returns unchanged)
	 * const id = Cache.multipartId('already-a-string');
	 * console.log(id); // "already-a-string"
	 */
	static multipartId (identifierArrayOrString, glue = "-") {
		let id = null;
		if ( Array.isArray(identifierArrayOrString) || typeof identifierArrayOrString === 'string') {
			id = ( Array.isArray(identifierArrayOrString) ) ? identifierArrayOrString.join(glue) : identifierArrayOrString;
		}
		return id;
	};

	/**
	 * Convert a date string to a Unix timestamp in seconds. Uses Date.parse() to
	 * parse the date string and converts the result from milliseconds to seconds,
	 * rounding up.
	 * 
	 * This method is useful for converting HTTP date headers (like "Expires" or
	 * "Last-Modified") into Unix timestamps for comparison and calculation.
	 * 
	 * Unparsable input returns 0, and the Unix epoch itself parses to 0. If
	 * Date.parse() throws, as it does for a Symbol, the error is logged with
	 * DebugAndLog.error and 0 is returned. The method works before Cache.init()
	 * and never uses timeZoneForInterval: a string without a UTC offset follows
	 * Date.parse() rules, which can use the process's local time zone (the TZ
	 * environment variable).
	 * 
	 * @param {string} date Date string to parse (e.g., "2011-10-10T14:48:00" or "Wed, 28 Jul 2021 12:24:11 GMT")
	 * @returns {number} The date in seconds since January 1, 1970, 00:00:00 UTC, or 0 if parsing fails
	 * @example
	 * const timestamp = Cache.parseToSeconds("2021-07-28T12:24:11Z");
	 * console.log(timestamp); // 1627475051
	 * 
	 * @example
	 * const timestamp = Cache.parseToSeconds("Wed, 28 Jul 2021 12:24:11 GMT");
	 * console.log(timestamp); // 1627475051
	 * 
	 * @example
	 * // Unparsable input returns 0
	 * const timestamp = Cache.parseToSeconds("not a date");
	 * console.log(timestamp); // 0
	 */
	static parseToSeconds(date) {
		return TimeUtils.parseToSeconds(date);
	};

	/**
	 * Get the next interval boundary at or after a timestamp. This is how
	 * expiration is set when a cache profile uses expirationIsOnInterval.
	 * Boundaries align to local time in the timezone set by timeZoneForInterval
	 * in Cache.init() ("Etc/UTC" by default, and before Cache.init()): the
	 * timestamp is shifted into local time, rounded up to the next multiple of
	 * the interval, and shifted back.
	 * 
	 * Where boundaries fall:
	 * - Intervals that divide 24 hours evenly fall on multiples of the interval
	 *   counted from local midnight. Every 15 seconds is mm:00, mm:15, mm:30, and
	 *   mm:45, every half hour is hh:00 and hh:30, every 4 hours is 00:00, 04:00,
	 *   08:00, 12:00, 16:00, and 20:00, and every 24 hours is local midnight.
	 * - Other intervals count from the Unix epoch (1970-01-01T00:00:00) in local
	 *   time rather than from midnight. A 5-hour boundary moves by an hour each
	 *   day, multi-day intervals such as 48 or 72 hours count days from
	 *   1970-01-01, and 168 hours (one week) falls on Thursdays, because the
	 *   epoch was a Thursday.
	 * - The UTC offset applies to every interval length, including an hour or
	 *   less. Boundaries stay on the local clock, so in a timezone whose offset
	 *   isn't a whole number of hours they sit off the UTC hour: hourly boundaries
	 *   fall at :30 past the UTC hour in Asia/Kolkata (UTC+5:30), and at :15 past
	 *   it in Asia/Kathmandu (UTC+5:45), where half-hourly boundaries fall at :15
	 *   and :45.
	 * 
	 * A timestamp already on a boundary returns itself, so an entry that expires
	 * there is expired immediately. A timestampInSeconds of 0, or an omitted one,
	 * means the current time.
	 * 
	 * Daylight saving time: each call uses the UTC offset in effect at the
	 * timestamp being rounded, so boundaries follow clock changes however long
	 * the execution environment stays up. A boundary calculated shortly before a
	 * change but falling after it is still off by the DST delta. In
	 * America/Chicago, a 4-hour interval from 1:30 AM CDT on 2026-11-01 ends at
	 * 3:00 AM CST rather than 4:00 AM. For a 24-hour interval, that's a boundary
	 * calculated between local midnight and the clock change on the day of the
	 * change.
	 * 
	 * Offsets and DST rules come from the IANA time zone data in the Node.js
	 * runtime, whose version Cache.info().tzDataVersion reports.
	 * 
	 * @param {number} intervalInSeconds The interval length in seconds, such as 900 for every 15 minutes, 3600 for hourly, or 86400 for daily
	 * @param {number} [timestampInSeconds=0] The timestamp to round up, in seconds since the Unix epoch. 0 or omitted means the current time
	 * @returns {number} The next interval boundary, in seconds since the Unix epoch
	 * @example
	 * // With timeZoneForInterval: "America/Chicago". 2026-01-15T18:10:00Z is 12:10 PM CST
	 * const timestamp = Cache.parseToSeconds("2026-01-15T18:10:00Z"); // 1768500600
	 * Cache.nextIntervalInSeconds(15 * 60, timestamp); // 1768500900, 12:15 PM CST
	 * Cache.nextIntervalInSeconds(4 * 60 * 60, timestamp); // 1768514400, 4:00 PM CST
	 * Cache.nextIntervalInSeconds(24 * 60 * 60, timestamp); // 1768543200, midnight CST on January 16
	 * 
	 * @example
	 * // Already on a boundary: 2026-01-15T18:00:00Z is 12:00 PM CST, so an hourly interval returns it
	 * Cache.nextIntervalInSeconds(3600, 1768500000); // 1768500000
	 * 
	 * @example
	 * // Calculate next hourly interval from the current time
	 * const nextHour = Cache.nextIntervalInSeconds(3600);
	 * console.log(new Date(nextHour * 1000)); // Next hour boundary
	 */
	static nextIntervalInSeconds(intervalInSeconds, timestampInSeconds = 0) {
		return TimeUtils.nextIntervalInSeconds(intervalInSeconds, timestampInSeconds);
	};


	/**
	 * Calculate the size of a string in kilobytes. Uses Buffer.byteLength() to
	 * determine the byte size based on the specified character encoding, then
	 * converts to KB (bytes / 1024).
	 * 
	 * This is a convenience wrapper around CacheData.calculateKBytes().
	 * 
	 * The result is rounded to 3 decimal places for precision (0.001 KB = 1 byte).
	 * 
	 * @param {string} aString The string to measure
	 * @param {string} [encode='utf8'] Character encoding to use for byte calculation
	 * @returns {number} String size in kilobytes, rounded to 3 decimal places
	 * @example
	 * const text = 'Hello, World!';
	 * const sizeKB = Cache.calculateKBytes(text);
	 * console.log(`Size: ${sizeKB} KB`);
	 * 
	 * @example
	 * const largeText = 'x'.repeat(10000);
	 * const sizeKB = Cache.calculateKBytes(largeText);
	 * console.log(`Size: ${sizeKB} KB`); // ~9.766 KB
	 */
	static calculateKBytes ( aString, encode = CacheData.PLAIN_ENCODING ) {
		return CacheData.calculateKBytes( aString, encode);
	};

	/**
	 * Convert a comma-delimited string or array to an array with all lowercase values.
	 * This method is useful for normalizing lists of header names or other identifiers
	 * for case-insensitive comparison.
	 * 
	 * If an array is provided, it is first converted to a comma-delimited string,
	 * then lowercased and split back into an array.
	 * 
	 * @param {string|Array.<string>} list Comma-delimited string or array to convert
	 * @returns {Array.<string>} Array with all values converted to lowercase
	 * @example
	 * const headers = Cache.convertToLowerCaseArray('Content-Type,Cache-Control,ETag');
	 * console.log(headers); // ['content-type', 'cache-control', 'etag']
	 * 
	 * @example
	 * const headers = Cache.convertToLowerCaseArray(['Content-Type', 'Cache-Control']);
	 * console.log(headers); // ['content-type', 'cache-control']
	 */
	static convertToLowerCaseArray(list) {

		// if it is an array, we'll convert to csv string
		if (Array.isArray(list)) {
			list = list.join(',');
		}

		// lowercase the string and then convert to an array
		return list.toLowerCase().split(',');
	};

	/**
	 * Internal method to parse and normalize the headersToRetain configuration.
	 * Converts either a comma-delimited string or array into an array of lowercase
	 * header names that should be retained from the origin response.
	 * 
	 * @private
	 * @param {string|Array.<string>} list Comma-delimited string or array of header names
	 * @returns {Array.<string>} Array of lowercase header names to retain
	 * @example
	 * // Called internally during Cache constructor
	 * const headers = this.#parseHeadersToRetain('Content-Type,Cache-Control');
	 * // Returns: ['content-type', 'cache-control']
	 */
	#parseHeadersToRetain (list) {
		return Cache.convertToLowerCaseArray(list);
	};

	/**
	 * Get the cache profile configuration for this Cache instance.
	 * Returns an object containing all the cache policy settings that were
	 * configured when this Cache object was created.
	 * 
	 * @returns {{
	 * 		overrideOriginHeaderExpiration: boolean,
	 * 		defaultExpirationInSeconds: number,
	 * 		defaultExpirationExtensionOnErrorInSeconds: number,
	 * 		expirationIsOnInterval: boolean,
	 * 		headersToRetain: Array<string>,
	 * 		hostId: string,
	 * 		pathId: string,
	 * 		encrypt: boolean
	 * }} Cache profile configuration object
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * const profile = cache.profile();
	 * console.log(`Expiration: ${profile.defaultExpirationInSeconds}s`);
	 * console.log(`Encrypted: ${profile.encrypt}`);
	 */
	profile () {
		return {
			overrideOriginHeaderExpiration: this.#overrideOriginHeaderExpiration,
			defaultExpirationInSeconds: this.#defaultExpirationInSeconds,
			defaultExpirationExtensionOnErrorInSeconds: this.#defaultExpirationExtensionOnErrorInSeconds,
			expirationIsOnInterval: this.#expirationIsOnInterval,
			headersToRetain: this.#headersToRetain,
			hostId: this.#hostId,
			pathId: this.#pathId,
			encrypt: this.#encrypt			
		}
	};

	/**
	 * Read cached data from storage (DynamoDB and potentially S3). This method
	 * first checks the in-memory cache (if enabled), then falls back to DynamoDB.
	 * 
	 * If data is found in the in-memory cache and not expired, it is returned
	 * immediately. Otherwise, data is fetched from DynamoDB and stored in the
	 * in-memory cache for future requests.
	 * 
	 * This method is called automatically by CacheableDataAccess.getData() and
	 * typically does not need to be called directly.
	 * 
	 * @returns {Promise<CacheDataFormat>} Formatted cache data with body, headers, expires, and statusCode
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * if (cache.needsRefresh()) {
	 *   console.log('Cache miss or expired');
	 * } else {
	 *   console.log('Cache hit:', cache.getBody());
	 * }
	 */
	async read () {

		return new Promise(async (resolve) => {

			if ( this.#store !== null ) {
				resolve(this.#store);
			} else if (Cache.#inMemoryOnly) {
				// In-memory only mode: never call CacheData.read(), DynamoDB, or S3
				const memResult = Cache.#inMemoryCache.get(this.#idHash);

				if (memResult.cache === 1) {
					// Cache hit
					this.#store = memResult.data;
					this.#status = Cache.STATUS_CACHE_IN_MEM;
					tools.DebugAndLog.debug(`In-memory cache hit (memory-only mode): ${this.#idHash}`);
				} else {
					// Expired (-1) or miss (0): treat both as miss, no stale fallback
					this.#store = CacheData.format(this.#syncedLaterTimestampInSeconds);
					this.#status = Cache.STATUS_NO_CACHE;
					tools.DebugAndLog.debug(`In-memory cache miss (memory-only mode): ${this.#idHash}`);
				}

				resolve(this.#store);
			} else {
				try {
					let staleData = null;
					
					// Check L0_Cache if feature is enabled
					if (Cache.#useInMemoryCache && Cache.#inMemoryCache !== null) {
						const memResult = Cache.#inMemoryCache.get(this.#idHash);
						
						if (memResult.cache === 1) {
							// Cache hit - return immediately
							this.#store = memResult.data;
							this.#status = Cache.STATUS_CACHE_IN_MEM;
							tools.DebugAndLog.debug(`In-memory cache hit: ${this.#idHash}`);
							resolve(this.#store);
							return;
						} else if (memResult.cache === -1) {
							// Expired - retain for potential fallback
							staleData = memResult.data;
							tools.DebugAndLog.debug(`In-memory cache expired, retaining stale data: ${this.#idHash}`);
						}
						// cache === 0 means miss, continue to DynamoDB
					}
					
					// Fetch from DynamoDB
					this.#store = await CacheData.read(this.#idHash, this.#syncedLaterTimestampInSeconds);
					this.#status = ( this.#store.cache.statusCode === null ) ? Cache.STATUS_NO_CACHE : Cache.STATUS_CACHE;
					
					// Store in L0_Cache if successful and feature enabled
					if (Cache.#useInMemoryCache && Cache.#inMemoryCache !== null && this.#store.cache.statusCode !== null) {
						const expiresAt = this.#store.cache.expires * 1000; // Convert to milliseconds
						Cache.#inMemoryCache.set(this.#idHash, this.#store, expiresAt);
						tools.DebugAndLog.debug(`Stored in L0_Cache: ${this.#idHash}`);
					}

					tools.DebugAndLog.debug(`Cache Read status: ${this.#status}`);

					resolve(this.#store);
				} catch (error) {
					// Error occurred - check if we have stale data to return
					if (staleData !== null) {
						// Calculate new expiration using error extension
						const newExpires = this.#syncedNowTimestampInSeconds + this.#defaultExpirationExtensionOnErrorInSeconds;
						const newExpiresAt = newExpires * 1000;
						
						// Update stale data expiration
						staleData.cache.expires = newExpires;
						
						// Store updated stale data back in L0_Cache
						if (Cache.#useInMemoryCache && Cache.#inMemoryCache !== null) {
							Cache.#inMemoryCache.set(this.#idHash, staleData, newExpiresAt);
						}
						
						this.#store = staleData;
						this.#status = Cache.STATUS_CACHE_ERROR;
						tools.DebugAndLog.warn(`Returning stale data due to error: ${this.#idHash}`);
					} else {
						this.#store = CacheData.format(this.#syncedLaterTimestampInSeconds);
						this.#status = Cache.STATUS_CACHE_ERROR;
					}

					tools.DebugAndLog.error(`Cache Read: Cannot read cached data for ${this.#idHash}: ${error?.message || 'Unknown error'}`, error?.stack);

					resolve(this.#store);
				};
			}

		});

	};

	/**
	 * Get diagnostic test data for this Cache instance. Returns an object containing
	 * the results of calling various getter methods, useful for debugging and
	 * verifying cache state.
	 * 
	 * This method is primarily for testing and debugging purposes.
	 * 
	 * @returns {{
	 * 		get: CacheDataFormat,
	 * 		getStatus: string,
	 * 		getETag: string,
	 * 		getLastModified: string,
	 * 		getExpires: number,
	 * 		getExpiresGMT: string,
	 * 		getHeaders: Object,
	 * 		getSyncedNowTimestampInSeconds: number,
	 * 		getBody: string,
	 * 		getIdHash: string,
	 * 		getClassification: string,
	 * 		needsRefresh: boolean,
	 * 		isExpired: boolean,
	 * 		isEmpty: boolean,
	 * 		isPrivate: boolean,
	 * 		isPublic: boolean,
	 * 		currentStatus: string,
	 * 		calculateDefaultExpires: number
	 * }} Object containing test data from various cache methods
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const testData = cache.test();
	 * console.log('Cache test data:', testData);
	 */
	test() {
		return {
			get: this.get(),
			getStatus: this.getStatus(),
			getETag: this.getETag(),
			getLastModified: this.getLastModified(),
			getExpires: this.getExpires(),
			getExpiresGMT: this.getExpiresGMT(),
			getHeaders: this.getHeaders(),
			getSyncedNowTimestampInSeconds: this.getSyncedNowTimestampInSeconds(),
			getBody: this.getBody(),
			getIdHash: this.getIdHash(),
			getClassification: this.getClassification(),
			needsRefresh: this.needsRefresh(),
			isExpired: this.isExpired(),
			isEmpty: this.isEmpty(),
			isPrivate: this.isPrivate(),
			isPublic: this.isPublic(),
			currentStatus: this.getStatus(),
			calculateDefaultExpires: this.calculateDefaultExpires()
		};
	};

	/**
	 * Get the complete cache data object. Returns the internal cache store
	 * containing the cached body, headers, expiration, and status code.
	 * 
	 * @returns {CacheDataFormat} The complete cache data object
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const data = cache.get();
	 * console.log(data.cache.body);
	 * console.log(data.cache.expires);
	 */
	get() {
		return this.#store;
	};

	/**
	 * Get the source status of the cache data. Returns a status string indicating
	 * where the data came from and its current state.
	 * 
	 * Possible values include:
	 * - Cache.STATUS_NO_CACHE: No cached data exists
	 * - Cache.STATUS_CACHE: Data from cache
	 * - Cache.STATUS_CACHE_IN_MEM: Data from in-memory cache
	 * - Cache.STATUS_EXPIRED: Cached data was expired
	 * - Cache.STATUS_CACHE_SAME: Cache updated but content unchanged
	 * - Cache.STATUS_ORIGINAL_NOT_MODIFIED: Origin returned 304 Not Modified
	 * - Cache.STATUS_ORIGINAL_ERROR: Error fetching from origin
	 * - Cache.STATUS_CACHE_ERROR: Error reading from cache
	 * - Cache.STATUS_FORCED: Cache update was forced
	 * 
	 * @returns {string} The source status string
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * console.log(`Data source: ${cache.getSourceStatus()}`);
	 */
	getSourceStatus() {
		return this.#status;
	};

	/**
	 * Get the ETag header value from the cached data. The ETag is used for
	 * cache validation and conditional requests.
	 * 
	 * Returns null if the ETag header is not present, is null, or is undefined.
	 * This method uses getHeader() internally, which normalizes undefined values
	 * to null for consistent behavior.
	 * 
	 * @returns {string|null} The ETag value, or null if not present, null, or undefined
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const etag = cache.getETag();
	 * if (etag !== null) {
	 *   console.log(`ETag: ${etag}`);
	 * }
	 */
	getETag() {
		return this.getHeader("etag");
	};

	/**
	 * Get the Last-Modified header value from the cached data. This timestamp
	 * indicates when the cached content was last modified at the origin.
	 * 
	 * Returns null if the Last-Modified header is not present, is null, or is undefined.
	 * This method uses getHeader() internally, which normalizes undefined values
	 * to null for consistent behavior.
	 * 
	 * @returns {string|null} The Last-Modified header value in HTTP date format, or null if not present, null, or undefined
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const lastModified = cache.getLastModified();
	 * if (lastModified !== null) {
	 *   console.log(`Last modified: ${lastModified}`);
	 * }
	 */
	getLastModified() {
		return this.getHeader("last-modified");
	};

	/**
	 * Get the expiration timestamp of the cached data. Returns the Unix timestamp
	 * (in seconds) when the cached data will expire.
	 * 
	 * @returns {number} Expiration timestamp in seconds since Unix epoch, or 0 if no cache data
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const expires = cache.getExpires();
	 * console.log(`Expires at: ${new Date(expires * 1000)}`);
	 */
	getExpires() {
		let exp = (this.#store !== null) ? this.#store.cache.expires : 0;
		return exp;
	};

	/**
	 * Get the expiration as an internet formatted date used in headers.
	 * 
	 * Example: "Wed, 28 Jul 2021 12:24:11 GMT"
	 * 
	 * @returns {string} The expiration formated for use in headers. Same as expires header.
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const expiresGMT = cache.getExpiresGMT();
	 * console.log(expiresGMT); // "Wed, 28 Jul 2021 12:24:11 GMT"
	 */
	getExpiresGMT() {
		return this.getHeader("expires");
	};

	/**
	 * Calculate the number of seconds remaining until the cached data expires.
	 * Returns 0 if the cache is already expired or if there is no cached data.
	 * 
	 * @returns {number} The number of seconds until expiration, or 0 if expired
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const secondsLeft = cache.calculateSecondsLeftUntilExpires();
	 * console.log(`Cache expires in ${secondsLeft} seconds`);
	 */
	calculateSecondsLeftUntilExpires() {
		let secondsLeftUntilExpires = this.getExpires() - TimeUtils.convertTimestampFromMilliToSeconds(Date.now());
		if (secondsLeftUntilExpires < 0) { secondsLeftUntilExpires = 0; }

		return secondsLeftUntilExpires;
	};

	/**
	 * Generate the value for the Cache-Control HTTP header. Returns a string
	 * containing the classification (public or private) and the max-age directive
	 * based on the time remaining until expiration.
	 * 
	 * Example output: "public, max-age=3600" or "private, max-age=300"
	 * 
	 * @returns {string} The Cache-Control header value
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const cacheControl = cache.getCacheControlHeaderValue();
	 * console.log(cacheControl); // "public, max-age=3600"
	 */
	getCacheControlHeaderValue() {
		return this.getClassification() +", max-age="+this.calculateSecondsLeftUntilExpires();
	};

	/**
	 * Get all HTTP headers from the cached data. Returns an object containing
	 * all header key-value pairs that were stored with the cached content.
	 * 
	 * @returns {Object|null} Object containing all cached headers, or null if no cache data
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const headers = cache.getHeaders();
	 * console.log(headers['content-type']);
	 * console.log(headers['etag']);
	 */
	getHeaders() {
		return (this.#store !== null && "headers" in this.#store.cache) ? this.#store.cache.headers : null;
	};

	/**
	 * Get the HTTP status code from the cached data. Returns the status code
	 * that was stored when the data was originally cached.
	 * 
	 * @returns {string|null} The HTTP status code (e.g., "200", "404"), or null if no cache data
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const statusCode = cache.getStatusCode();
	 * console.log(`Status: ${statusCode}`); // "200"
	 */
	getStatusCode() {
		return (this.#store !== null && "statusCode" in this.#store.cache) ? this.#store.cache.statusCode : null;
	};

	/**
	 * Get the current error code for this cache instance. Returns a non-zero
	 * error code if an error occurred during cache operations, or 0 if no error.
	 * 
	 * Error codes are typically HTTP status codes (400+) that were encountered
	 * when trying to refresh the cache from the origin.
	 * 
	 * @returns {number} The error code, or 0 if no error
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const errorCode = cache.getErrorCode();
	 * if (errorCode >= 400) {
	 *   console.log(`Error occurred: ${errorCode}`);
	 * }
	 */
	getErrorCode() {
		return this.#errorCode;
	};

	/**
	 * Get the classification of the cached data. Returns "private" if the data
	 * is encrypted, or "public" if not encrypted.
	 * 
	 * This classification is used in the Cache-Control header to indicate how
	 * the data should be treated by intermediate caches and proxies.
	 * 
	 * @returns {string} Either "private" (encrypted) or "public" (not encrypted)
	 * @example
	 * const cache = new Cache(connection, { encrypt: true });
	 * console.log(cache.getClassification()); // "private"
	 * 
	 * const publicCache = new Cache(connection, { encrypt: false });
	 * console.log(publicCache.getClassification()); // "public"
	 */
	getClassification() {
		return (this.#encrypt ? Cache.PRIVATE : Cache.PUBLIC );
	};

	/**
	 * Get the synchronized "now" timestamp in seconds. This timestamp is set when
	 * the Cache object is created and remains constant throughout the cache operation,
	 * providing a consistent time base for expiration calculations.
	 * 
	 * @returns {number} The timestamp in seconds when this Cache object was created
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * const now = cache.getSyncedNowTimestampInSeconds();
	 * console.log(`Cache created at: ${new Date(now * 1000)}`);
	 */
	getSyncedNowTimestampInSeconds() {
		return this.#syncedNowTimestampInSeconds;
	};

	/**
	 * Get a specific header value from the cached data by key. Header keys are
	 * case-insensitive (stored as lowercase).
	 * 
	 * Returns null if the header doesn't exist, has a null value, or has an undefined value.
	 * This normalization ensures consistent behavior for conditional checks and prevents
	 * undefined values from being passed to HTTP headers.
	 * 
	 * Note: This method normalizes undefined to null. If a header key exists but has an
	 * undefined value, this method returns null (never undefined). This ensures that
	 * conditional checks like `!== null` work reliably.
	 * 
	 * @param {string} key The header key to retrieve (case-insensitive)
	 * @returns {string|number|null} The header value, or null if the header doesn't exist, is null, or is undefined
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const contentType = cache.getHeader('content-type');
	 * const etag = cache.getHeader('ETag'); // Case-insensitive
	 * console.log(`Content-Type: ${contentType}`);
	 * 
	 * @example
	 * // Undefined values are normalized to null
	 * const undefinedHeader = cache.getHeader('missing-header');
	 * console.log(undefinedHeader === null); // true (never undefined)
	 */
	getHeader(key) {
		let headers = this.getHeaders();
		if (headers === null || !(key in headers)) {
			return null;
		}
		// Normalize undefined to null for consistent behavior
		const value = headers[key];
		return (value === undefined || value === null) ? null : value;
	};

	/**
	 * Get the cached body content. Optionally parses JSON content into an object.
	 * 
	 * By default, returns the body as a string (which may be JSON-encoded). If
	 * parseBody is true, attempts to parse the body as JSON and return an object.
	 * If parsing fails, as it does for non-JSON content such as HTML, RSS, XML, or
	 * plain text, the original string is returned unchanged and nothing is logged
	 * above debug level.
	 * 
	 * @param {boolean} [parseBody=false] If true, parse JSON body into an object
	 * @returns {string|Object|null} The body as a string, parsed object, or null if no cache data
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * 
	 * // Get body as string
	 * const bodyStr = cache.getBody();
	 * console.log(bodyStr); // '{"data":"value"}'
	 * 
	 * // Get body as parsed object
	 * const bodyObj = cache.getBody(true);
	 * console.log(bodyObj.data); // 'value'
	 */
	getBody(parseBody = false) {
		let body = (this.#store !== null) ? this.#store.cache.body : null;
		let bodyToReturn = null;

		try {
			bodyToReturn = (body !== null && parseBody) ? JSON.parse(body) : body;
		} catch (error) {
			// Non-JSON content (HTML, RSS, XML, text, etc.) is a normal, handled case: the
			// original string is returned as documented, so this is not an error condition.
			tools.DebugAndLog.debug(`Cache.getBody() body is not valid JSON, returning original string: ${error?.message || 'Unknown error'}`);
		};

		return (( bodyToReturn !== null) ? bodyToReturn : body );
	};

	/**
	 * Get a plain data response object containing the status code, headers, and body.
	 * This is a simplified response format suitable for internal use.
	 * 
	 * For a full HTTP response suitable for API Gateway, use generateResponseForAPIGateway() instead.
	 * 
	 * @param {boolean} [parseBody=false] If true, parse JSON body into an object
	 * @returns {{statusCode: string, headers: Object, body: string|Object}|null} Response object, or null if no cache data
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * const response = cache.getResponse();
	 * console.log(response.statusCode); // "200"
	 * console.log(response.headers['content-type']);
	 * console.log(response.body);
	 */
	getResponse(parseBody = false) {
		let response = null;

		if (this.#store !== null) {
			response = {
				statusCode: this.getStatusCode(),
				headers: this.getHeaders(),
				body: ( this.getBody(parseBody))
			};
		}

		return response;
	};

	/**
	 * Generate a complete HTTP response suitable for AWS API Gateway. This method
	 * adds standard headers (CORS, Cache-Control, data source), handles conditional
	 * requests (If-None-Match, If-Modified-Since), and formats the response according
	 * to API Gateway requirements.
	 * 
	 * If the client's ETag or Last-Modified matches the cached data, returns a
	 * 304 Not Modified response with no body.
	 * 
	 * The `access-control-allow-origin` header depends on the referrer allow-list.
	 * When no allow-list is set, the header is `*`. When an allow-list is set, the
	 * header is never `*`: it carries the origin of the request when
	 * `parameters.clientRequest` is given and its referrer is accepted, and is left
	 * out when the referrer is rejected or `clientRequest` is not given (a warning
	 * is logged once in that case). While an allow-list is set, `Origin` is added to
	 * the `vary` header. This applies to 200 and 304 responses.
	 * 
	 * @param {Object} parameters Configuration parameters for the response
	 * @param {string} [parameters.ifNoneMatch] The If-None-Match header value from the client request
	 * @param {string} [parameters.ifModifiedSince] The If-Modified-Since header value from the client request
	 * @param {tools.ClientRequest} [parameters.clientRequest] The request. Required for an `access-control-allow-origin` header while a referrer allow-list is set
	 * @returns {{statusCode: string, headers: Object, body: string|null}} Complete HTTP response for API Gateway
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * 
	 * const response = cache.generateResponseForAPIGateway({
	 *   ifNoneMatch: event.headers['if-none-match'],
	 *   ifModifiedSince: event.headers['if-modified-since']
	 * });
	 * 
	 * return response; // Return to API Gateway
	 * 
	 * @example
	 * // With a referrer allow-list set, pass the request so the response carries
	 * // a matching access-control-allow-origin header for an accepted referrer
	 * const response = cache.generateResponseForAPIGateway({
	 *   ifNoneMatch: event.headers['if-none-match'],
	 *   ifModifiedSince: event.headers['if-modified-since'],
	 *   clientRequest: REQ
	 * });
	 */
	generateResponseForAPIGateway( parameters ) {

		const ifNoneMatch = ( ("ifNoneMatch" in parameters) ? parameters.ifNoneMatch : null);
		const ifModifiedSince = ( ("ifModifiedSince" in parameters) ? parameters.ifModifiedSince : null);

		const requiresValidReferrer = tools.ClientRequest.requiresValidReferrer();

		const response = this.getResponse(false);

		const additionalHeaders = {
            "cache-control": this.getCacheControlHeaderValue(),
            "x-cprxy-data-source": this.getSourceStatus()
        };

		if (!requiresValidReferrer) {
			additionalHeaders["access-control-allow-origin"] = "*";
		}

        // see if the client sent conditionals to elicit a 304 not modified and respond accordingly
        if ( 
			(ifNoneMatch !== null && "etag" in response.headers && ifNoneMatch === response.headers.etag) 
            || (ifModifiedSince !== null &&  "last-modified" in response.headers && Date.parse(ifModifiedSince) >= Date.parse(response.headers['last-modified']) )
		) {
            // etag and last-modified match, so the client has the most recent copy in it's cache
            response.statusCode = "304"; // return a Not Modified
            response.body = null;
        }

        /*
        Note: The response for an OK (200) status can be empty ("")
        However, if a response code is not allowed to return a body, it is set
        to null to signify that it should not be included in the response and 
        filtered out at this step.
        */

        // set the statusCode if null
        if (response.statusCode === null) { 
			response.statusCode = "200";
		}

		response.headers = Object.assign(response.headers, additionalHeaders);

		if (requiresValidReferrer) {
			// >! With an allow-list set, never send "*": send the matching origin for an accepted referrer, or no header
			const clientRequest = parameters.clientRequest;
			let allowOrigin = null;
			if (ReferrerMatcher.isClientRequestLike(clientRequest)) {
				allowOrigin = ReferrerMatcher.accessControlAllowOrigin(clientRequest);
			} else if (!Cache.#hasWarnedMissingClientRequest) {
				Cache.#hasWarnedMissingClientRequest = true;
				tools.DebugAndLog.warn("Cache.generateResponseForAPIGateway(): a referrer allow-list is set but parameters.clientRequest was not given, so access-control-allow-origin is not sent. Pass the ClientRequest: generateResponseForAPIGateway({ ifNoneMatch, ifModifiedSince, clientRequest }).");
			}
			// >! Remove any cached or retained ACAO header in any letter case before setting the computed value
			ReferrerMatcher.setAllowOriginHeader(response.headers, "access-control-allow-origin", allowOrigin);
			ReferrerMatcher.appendVaryOrigin(response.headers);
		}

		return response;

	};

	/**
	 * Get the unique identifier hash for this cache entry. The hash is produced by
	 * `Cache.generateIdHash` from the three inputs `CacheableDataAccess.getData()`
	 * combines — `data`, `connection` (every field except `connection.options`),
	 * and the full `cachePolicy` — together with the two-tier salt (`sharedCacheId`
	 * when configured, otherwise `AWS_LAMBDA_FUNCTION_NAME`). It uniquely identifies
	 * this specific cache entry.
	 * 
	 * @returns {string} The unique cache identifier hash
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * const idHash = cache.getIdHash();
	 * console.log(`Cache ID: ${idHash}`);
	 */
	getIdHash() {
		return this.#idHash;
	};

	/**
	 * Check if the cache needs to be refreshed. Returns true if the cache is
	 * expired or empty, indicating that fresh data should be fetched from the origin.
	 * 
	 * @returns {boolean} True if cache needs refresh, false otherwise
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * if (cache.needsRefresh()) {
	 *   console.log('Fetching fresh data from origin');
	 *   // Fetch and update cache
	 * }
	 */
	needsRefresh() {
		return (this.isExpired() || this.isEmpty());
	};

	/**
	 * Check if the cached data has expired. Compares the expiration timestamp
	 * with the current time to determine if the cache is still valid. A Cache
	 * with no stored data counts as expired.
	 * 
	 * @returns {boolean} True if cache is expired, false if still valid
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * if (cache.isExpired()) {
	 *   console.log('Cache has expired');
	 * }
	 */
	isExpired() {
		const expires = this.getExpires();
		return expires === 0 || TimeUtils.convertTimestampFromSecondsToMilli(expires) <= Date.now();
	};

	/**
	 * Check if the cache is empty (no cached data exists). Returns true if there
	 * is no cached data, indicating this is a cache miss.
	 * 
	 * @returns {boolean} True if cache is empty, false if data exists
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * if (cache.isEmpty()) {
	 *   console.log('Cache miss - no data found');
	 * }
	 */
	isEmpty() {
		return (this.#store.cache.statusCode === null);
	};

	/**
	 * Check if the cache is configured for private (encrypted) storage.
	 * Private caches encrypt data at rest for sensitive content.
	 * 
	 * @returns {boolean} True if cache is private/encrypted, false otherwise
	 * @example
	 * const cache = new Cache(connection, { encrypt: true });
	 * if (cache.isPrivate()) {
	 *   console.log('Cache data is encrypted');
	 * }
	 */
	isPrivate() {
		return this.#encrypt;
	};

	/**
	 * Check if the cache is configured for public (non-encrypted) storage.
	 * Public caches do not encrypt data at rest.
	 * 
	 * @returns {boolean} True if cache is public/non-encrypted, false otherwise
	 * @example
	 * const cache = new Cache(connection, { encrypt: false });
	 * if (cache.isPublic()) {
	 *   console.log('Cache data is not encrypted');
	 * }
	 */
	isPublic() {
		return !this.#encrypt;
	};

	/**
	 * Extend the expiration time of the cached data. This method is used when
	 * the origin returns a 304 Not Modified response or when an error occurs
	 * fetching fresh data.
	 * 
	 * If an error occurred (reason is STATUS_ORIGINAL_ERROR), the cache is extended
	 * by defaultExpirationExtensionOnErrorInSeconds. Otherwise, it's extended by
	 * the specified seconds or the default expiration time.
	 * 
	 * @param {string} reason Reason for extending: Cache.STATUS_ORIGINAL_ERROR or Cache.STATUS_ORIGINAL_NOT_MODIFIED
	 * @param {number} [seconds=0] Number of seconds to extend (0 = use default)
	 * @param {number} [errorCode=0] HTTP error code if extending due to error
	 * @returns {Promise<boolean>} True if extension was successful, false otherwise
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * 
	 * // Extend due to 304 Not Modified
	 * await cache.extendExpires(Cache.STATUS_ORIGINAL_NOT_MODIFIED);
	 * 
	 * // Extend due to error
	 * await cache.extendExpires(Cache.STATUS_ORIGINAL_ERROR, 0, 500);
	 */
	async extendExpires(reason, seconds = 0, errorCode = 0) {

		let returnStatus = false;

		return new Promise(async (resolve) => {

			try {
				
				let cache = this.#store.cache;

				// we will extend based on error extention if in error, we'll look at passed seconds and non-error default later
				if (seconds === 0 && reason === Cache.STATUS_ORIGINAL_ERROR) {
					seconds = this.#defaultExpirationExtensionOnErrorInSeconds;
				}

				// if the cache exists, we'll extend it
				if ( cache !== null ) {
					// statusCode
					let statusCode = (cache.statusCode !== null) ? cache.statusCode : errorCode ; 

					// we are going to create a new expires header, so delete it if it exists so we start from now()
					if (cache.headers !== null && "expires" in cache.headers) { delete cache.headers.expires; }

					// calculate the new expires based on default (seconds === 0) or now() + seconds passed to this function
					let expires = (seconds === 0) ? this.calculateDefaultExpires() : this.#syncedNowTimestampInSeconds + seconds;

					// if a reason was passed, use it only if it is a valid reason for extending. Otherwise null
					let status = (reason === Cache.STATUS_ORIGINAL_ERROR || reason === Cache.STATUS_ORIGINAL_NOT_MODIFIED) ? reason : null;

					// if we received an error, add it in in case we want to evaluate further
					if (errorCode >= 400) { this.#errorCode = errorCode; }

					// perform the update with existing info, but new expires and status
					await this.update( cache.body,  cache.headers, statusCode, expires, status);
				} else {
					tools.DebugAndLog.debug("Cache is null. Nothing to extend.");
				}

				returnStatus = true;

			} catch (error) {
				tools.DebugAndLog.error(`Unable to extend cache: ${error?.message || 'Unknown error'}`, error?.stack);
			} finally {
				resolve(returnStatus);
			};

		});


	};

	/**
	 * Calculate the default expiration timestamp for cached data. If expiration
	 * is configured to use intervals, calculates the next interval boundary.
	 * Otherwise, returns the synced later timestamp (now + default expiration).
	 * 
	 * @returns {number} The default expiration timestamp in seconds
	 * @example
	 * const cache = new Cache(connection, { expirationIsOnInterval: true, defaultExpirationInSeconds: 3600 });
	 * const expires = cache.calculateDefaultExpires();
	 * console.log(`Default expiration: ${new Date(expires * 1000)}`);
	 */
	calculateDefaultExpires() {
		return (this.#expirationIsOnInterval) ? Cache.nextIntervalInSeconds(this.#defaultExpirationInSeconds, this.#syncedNowTimestampInSeconds) : this.#syncedLaterTimestampInSeconds;
	};

	/**
	 * Get the current status of the cache. Returns a status string indicating
	 * the source and state of the cached data.
	 * 
	 * This is an alias for getSourceStatus().
	 * 
	 * @returns {string} The cache status string
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * console.log(`Status: ${cache.getStatus()}`);
	 */
	getStatus() {
		return this.#status;
	};

	/**
	 * Store data in cache. Updates the cache with new content, headers, status code,
	 * and expiration time. This method handles header normalization, expiration
	 * calculation, and writes the data to both DynamoDB and S3 (if needed).
	 * 
	 * The method automatically:
	 * - Lowercases all header keys for consistency
	 * - Retains specified headers from the origin response
	 * - Generates ETag and Last-Modified headers if not present
	 * - Calculates expiration based on origin headers or default settings
	 * - Encrypts data if configured as private
	 * - Routes large items to S3 storage
	 * 
	 * @param {string|Object} body The content body to cache (will be stringified if object)
	 * @param {Object} headers HTTP headers from the origin response
	 * @param {string|number} [statusCode=200] HTTP status code from the origin
	 * @param {number} [expires=0] Expiration Unix timestamp in seconds (0 = calculate default)
	 * @param {string|null} [status=null] Optional status override (e.g., Cache.STATUS_FORCED)
	 * @returns {Promise<CacheDataFormat>} Representation of data stored in cache
	 * @example
	 * const cache = new Cache(connection, cacheProfile);
	 * await cache.read();
	 * 
	 * // Update cache with fresh data
	 * const body = JSON.stringify({ data: 'value' });
	 * const headers = { 'content-type': 'application/json' };
	 * await cache.update(body, headers, 200);
	 * 
	 * console.log(`Cache updated: ${cache.getStatus()}`);
	 */
	async update (body, headers, statusCode = 200, expires = 0, status = null) {

		return new Promise(async (resolve) => {

			// Guard clause: In-memory only mode stores directly without encryption, DynamoDB, or S3
			if (Cache.#inMemoryOnly) {
				// Calculate expiration
				if (isNaN(expires) || expires === 0) {
					expires = this.calculateDefaultExpires();
				}

				// Format data into CacheDataFormat structure (no encryption)
				const formattedData = CacheData.format(expires, body, headers, statusCode);

				// Store in InMemoryCache with expiration in milliseconds
				const expiresAtMs = expires * 1000;
				Cache.#inMemoryCache.set(this.#idHash, formattedData, expiresAtMs);

				// Set store and status
				this.#store = formattedData;
				this.#status = Cache.STATUS_CACHE_IN_MEM;

				tools.DebugAndLog.debug(`Stored in in-memory cache (memory-only mode): ${this.#idHash}`);
				resolve(this.#store);
				return;
			}

			const prev = {
				eTag: this.getETag(),
				modified: this.getLastModified(),
				expired: this.isExpired(),
				empty: this.isEmpty()
			};

			// lowercase all the header keys so we can evaluate each
			headers = Cache.lowerCaseKeys(headers);

			/* Bring in headers
			We'll keep the etag and last-modified. Also any specified
			*/
			let defaultHeadersToRetain = [
				"content-type",
				"etag",
				"last-modified",
				"ratelimit-limit",
				"ratelimit-remaining",
				"ratelimit-reset",
				"x-ratelimit-limit",
				"x-ratelimit-remaining",
				"x-ratelimit-reset",
				"retry-after"
			];

			// combine the standard headers with the headers specified for endpoint in custom/policies.json
			let ptHeaders = [].concat(this.#headersToRetain, defaultHeadersToRetain);

			// lowercase the headers we are looking for
			let passThrough = ptHeaders.map(element => {
				return element.toLowerCase();
			});

			let headersForCache = {};

			// retain specified headers
			passThrough.forEach(function( key ) {
				if (key in headers) { headersForCache[key] = headers[key]; }
			});

			// we'll set the default expires, in case the expires in header does not work out, or we don't use the header expires
			if ( isNaN(expires) || expires === 0) {
				expires = this.calculateDefaultExpires();
			}
			
			// get the expires and max age (as timestamp)from headers if we don't insist on overriding
			// unlike etag and last-modified, we won't move them over, but let the expires param in .update() do the talking
			if ( !this.#overrideOriginHeaderExpiration && ("expires" in headers || ("cache-control" in headers && headers['cache-control'].includes("max-age") ))) { 

				let age = this.#syncedNowTimestampInSeconds;
				let exp = this.#syncedNowTimestampInSeconds;

				if ("cache-control" in headers && headers['cache-control'].includes("max-age")) {
					// extract max-age
					let cacheControl = headers['cache-control'].split(",");
					for(const p of cacheControl) {
						if(p.trim().startsWith("max-age")) {
							let maxage = parseInt(p.trim().split("=")[1], 10);
							age = this.#syncedNowTimestampInSeconds + maxage; // convert to timestamp
							break; // break out of for
						}
					}
				}

				if ("expires" in headers) {
					exp = Cache.parseToSeconds(headers.expires);
				}

				// we will take the greater of max-age or expires, and if they are not 0 and not past, use it as expTimestamp
				let max = ( exp > age ) ? exp : age;
				if ( max !== 0 && expires > this.#syncedNowTimestampInSeconds) { expires = max; }

			}

			/* Write to Cache
			We are now ready to write to the cache
			*/
			try {
				this.#store = await CacheData.write(this.#idHash, this.#syncedNowTimestampInSeconds, body, headersForCache, this.#hostId, this.#pathId, expires, statusCode, this.#encrypt);

				if (status === null) {
					if (prev.empty) {
						status = Cache.STATUS_NO_CACHE;
					} else if (this.getETag() === prev.eTag || this.getLastModified() === prev.modified) {
						status = Cache.STATUS_CACHE_SAME;
					} else if (prev.expired) {
						status = Cache.STATUS_EXPIRED;
					} else {
						status = Cache.STATUS_FORCED;
					}					
				}

				this.#status = status; 

				tools.DebugAndLog.debug("Cache Updated "+this.getStatus()+": "+this.#idHash);
				
			} catch (error) {
				tools.DebugAndLog.error(`Cannot copy cached data to local store for evaluation: ${this.#idHash} ${error?.message || 'Unknown error'}`, error?.stack);
				if ( this.#store === null ) {
					this.#store = CacheData.format(this.#syncedLaterTimestampInSeconds);
				}
				this.#status = Cache.STATUS_CACHE_ERROR;
			} finally {
				resolve(this.#store);
			}

		});
	};
};

/**
 * The CacheableDataAccess object provides an interface to 
 * the cache. It is responsible for reading from and writing to cache.
 * All requests to data go through CacheableDataAccess.getData
 * 
 * Before using CacheableDataAccess, the Cache must be initialized. 
 * 
 * @example
 * // Init should be done outside the handler
 * Cache.init({parameters});
 * 
 * // Then you can then make a request in the handler
 * // sending it through CacheableDataAccess:
 * const { cache } = require("@63klabs/cache-data");
 * const cacheObj = await cache.CacheableDataAccess.getData(
 *		cacheCfg, 
 *		yourFetchFunction,
 *		conn, 
 *		daoQuery
 *	);
 */
class CacheableDataAccess {
	constructor() { };

	static #prevId = -1;

	/**
	 * Internal method to generate sequential IDs for logging and tracking cache requests.
	 * Each call increments and returns the next ID in the sequence.
	 * 
	 * @private
	 * @returns {string} The next sequential ID as a string
	 * @example
	 * // Called internally by CacheableDataAccess.getData()
	 * const id = CacheableDataAccess.#getNextId(); // "0", "1", "2", etc.
	 */
	static #getNextId() {
		this.#prevId++;
		return ""+this.#prevId;
	};

	/**
	 * Prime (refresh) runtime environment variables and cached secrets. This method
	 * can be called to update values that may have changed since initialization.
	 * 
	 * This is a convenience wrapper around CacheData.prime().
	 * 
	 * @returns {Promise<boolean>} True if priming was successful, false if an error occurred
	 * @example
	 * // Prime before making cache requests
	 * await CacheableDataAccess.prime();
	 * const cache = await CacheableDataAccess.getData(cachePolicy, fetchFn, connection, data);
	 */
	static async prime() {
		return CacheData.prime();
	};

	/**
	 * Data access object that will evaluate the cache and make a request to 
	 * an endpoint to refresh.
	 * 
	 * @param {object} cachePolicy A cache policy object with properties: overrideOriginHeaderExpiration (boolean), defaultExpirationInSeconds (number), expirationIsOnInterval (boolean), headersToRetain (Array|string), hostId (string), pathId (string), encrypt (boolean)
	 * @param {Function} apiCallFunction The function to call in order to make the request. This function can call ANY datasource (file, http endpoint, etc) as long as it returns a DAO object
	 * @param {object} connection A connection object that specifies an id, location, and connection details for the apiCallFunction to access data. If you have a Connection object pass conn.toObject(). Properties: method (string), protocol (string), host (string), path (string), parameters (object), headers (object), body (string, for POST requests), options (object with timeout in ms)
	 * @param {object} [data=null] An object passed to the apiCallFunction as a parameter. Set to null if the apiCallFunction does not require a data param
	 * @param {object} [tags={}] For logging. Do not include sensitive information.
	 * @returns {Promise<Cache>} A Cache object with either cached or fresh data.
	 * @example
	 * const cachePolicy = {
	 *   overrideOriginHeaderExpiration: true, 
	 *   defaultExpirationInSeconds: 60,
	 *   expirationIsOnInterval: true,
	 *   headersToRetain: [],
	 *   hostId: 'api.example.com',
	 *   pathId: '/users',
	 *   encrypt: true
	 * };
	 *
	 * const connection = {
	 *   method: 'GET',
	 *   protocol: 'https',
	 *   host: 'api.example.com',
	 *   path: '/users/123',
	 *   parameters: {},
	 *   headers: {},
	 *   options: {timeout: 5000}
	 * };
	 *
	 * const cache = await CacheableDataAccess.getData(
	 *   cachePolicy,
	 *   endpoint.send,
	 *   connection,
	 *   null,
	 *   {path: 'users', id: '123'}
	 * );
	 */
	static async getData(cachePolicy, apiCallFunction, connection, data = null, tags = {} ) {

		return new Promise(async (resolve) => {

			CacheData.prime(); // prime anything we'll need that may have changed since init, we'll await the result before read and write

			/* tags and id have no bearing on the idHash, it is only for human readable logs */
			if ( !("path" in tags) ) { tags.path = [cachePolicy.hostId.replace(/^\/|\/$/g, ''), cachePolicy.pathId.replace(/^\/|\/$/g, '')]; } // we don't want extra / in the glue
			if ( !("id" in tags) ) { tags.id = this.#getNextId(); }
			
			tags.path = Cache.multipartId(tags.path, "/");
			tags.id = Cache.multipartId(tags.id, "/");

			const timer = new tools.Timer(`timerGetCacheableData_${tags.path}::${tags.id}`, true);
			const idToHash = { data: data, connection: connection, cachePolicy: cachePolicy };
			const cache = new Cache(idToHash, cachePolicy);
			const idHash = cache.getIdHash();

			// Extract forceRefresh from connection options (strict boolean check)
			const forceRefresh = connection?.options?.forceRefresh === true;

			try {
				
				await cache.read();

				if ( forceRefresh || cache.needsRefresh() ) {

					tools.DebugAndLog.debug("Cache needs refresh.");

					// >! Work on an internal deep copy so the caller's connection object is never mutated.
					// >! Mutating the caller's object caused id_hash drift when the reference was reused
					// >! across warm invocations (see spec 1-4-0-cache-key-generation-docs, Requirement 7).
					// The hash was already computed above from the caller's original connection, so
					// fresh-per-call callers continue to receive a byte-identical id_hash.
					const requestConnection = tools.safeClone(connection);

					// add etag and last modified to the copy
					if ( !("headers" in requestConnection) ) { requestConnection.headers = {}; }
					
					// Sanitize existing headers to remove invalid values (including string "undefined")
					for (const key in requestConnection.headers) {
						if (!Cache._isValidHeaderValue(requestConnection.headers[key])) {
							delete requestConnection.headers[key];
							tools.DebugAndLog.debug(`Removed invalid header value for "${key}": ${requestConnection.headers[key]}`);
						}
					}
					
					const etag = cache.getETag();
					if ( !("if-none-match" in requestConnection.headers) && Cache._isValidHeaderValue(etag)) { 
						requestConnection.headers['if-none-match'] = etag;
					}
					
					const lastModified = cache.getLastModified();
					if (!("if-modified-since" in requestConnection.headers) && Cache._isValidHeaderValue(lastModified)) { 
						requestConnection.headers['if-modified-since'] = lastModified; 
					}

					// request data from original source
					let originalSource = await apiCallFunction(requestConnection, data);
					
					if ( originalSource.success ) {

						try {
							// check header and status for 304 not modified
							if (originalSource.statusCode === 304) {
                                tools.DebugAndLog.debug("Received 304 Not Modified. Extending cache");
								await cache.extendExpires(Cache.STATUS_ORIGINAL_NOT_MODIFIED, 0, originalSource.statusCode);
							} else {
								let body = ( typeof originalSource.body !== "object" ) ? originalSource.body : JSON.stringify(originalSource.body);
								await CacheData.prime(); // can't proceed until we have the secrets
								// Pass STATUS_FORCED when forceRefresh triggered the fetch on non-expired cache
								const status = (forceRefresh && !cache.needsRefresh()) ? Cache.STATUS_FORCED : null;
								await cache.update(body, originalSource.headers, originalSource.statusCode, 0, status);
							}
							
						} catch (error) {
							tools.DebugAndLog.error(`Not successful in creating cache: ${idHash} (${tags.path}/${tags.id}) ${error?.message || 'Unknown error'}`, error?.stack);
						}

					} else {

						tools.DebugAndLog.error(`${originalSource.statusCode} | Not successful in getting data from original source for cache. Extending cache expires. ${idHash} (${tags.path}/${tags.id})`, originalSource);
						await cache.extendExpires(Cache.STATUS_ORIGINAL_ERROR, 0, originalSource.statusCode);

					}
				}

				timer.stop();
				tools.DebugAndLog.log(`${idHash} | ${tags.path} | ${cache.getStatus()} | ${timer.elapsed()}`, "CACHE");
				resolve(cache);

			} catch (error) {
				timer.stop();
				tools.DebugAndLog.error(`Error while getting data: (${tags.path}/${tags.id}) ${error?.message || 'Unknown error'}`, error?.stack);
				resolve(cache);
			};
		});
	};
};

/**
 * TestHarness provides access to internal classes for testing purposes only.
 * This class should NEVER be used in production code - it exists solely to
 * enable proper testing of the cache-dao module without exposing internal
 * implementation details to end users.
 * 
 * @private
 * @example
 * // In tests only - DO NOT use in production
 * import { TestHarness } from '../../src/lib/dao-cache.js';
 * const { CacheData } = TestHarness.getInternals();
 * 
 * // Mock CacheData.read for testing
 * const originalRead = CacheData.read;
 * CacheData.read = async () => ({ cache: { body: 'test', headers: {} } });
 * // ... run tests ...
 * CacheData.read = originalRead; // Restore
 */
class TestHarness {
	/**
	 * Get access to internal classes for testing purposes.
	 * WARNING: This method is for testing only and should never be used in production.
	 * 
	 * @returns {{CacheData: typeof CacheData, S3Cache: typeof S3Cache, DynamoDbCache: typeof DynamoDbCache}} Object containing internal classes
	 * @example
	 * // In tests only - DO NOT use in production
	 * const { CacheData, S3Cache, DynamoDbCache } = TestHarness.getInternals();
	 * 
	 * // Mock CacheData.read for property-based testing
	 * const originalRead = CacheData.read;
	 * CacheData.read = async () => ({
	 *   cache: { body: 'test', headers: { 'content-type': 'application/json' }, expires: 1234567890, statusCode: '200' }
	 * });
	 */
	static getInternals() {
		return {
			CacheData,
			S3Cache,
			DynamoDbCache
		};
	}
}

module.exports = {
	Cache,
	CacheableDataAccess,
	TestHarness
};