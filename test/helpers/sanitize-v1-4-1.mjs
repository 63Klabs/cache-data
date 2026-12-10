/* eslint-disable -- verbatim copy of the pre-change implementation; it is an oracle and must not be edited to satisfy lint */
/**
 * Oracle: the pre-change sanitize() and obfuscate().
 *
 * Copied from src/lib/tools/utils.js at commit a4a9b63 (v1.4.2 before spec
 * 1-4-2-sanitize-masks-only-part-of-a-secret-value), with the DataHasher
 * require removed and no other change to the logic.
 *
 * Purpose: the reference output for properties P3 and P7 in
 * test/utils/property/sanitize-property-tests.jest.mjs. This file must not
 * change, and src/ must not import it.
 */

/**
 * Given a secret string, returns a string padded out at the beginning
 * with * or passed character leaving only the specified number of characters unobfuscated.
 * 
 * For example, if 123456789123456 was passed with default keep, padding character, and length,
 * ******3456 would be returned.
 * 
 * No more than 25% of the string, or 6 characters may be kept, whichever is lesser.
 * @param {string} str The secret string to obfuscate
 * @param {Object} options
 * @param {number} options.keep The number of characters to keep unobfuscated on the end. 4 is default
 * @param {string} options.char The character to pad out with. '*' is default
 * @param {number} options.len Length of the result string
 * @returns Last few characters padded by * or (passed character) from start
 */
const obfuscate = function(str, options = {}) {
	if ( !( "keep" in options) ) { options.keep = 4; }
	if ( !( "char" in options) ) { options.char = '*'; }
	if ( !( "len" in options)  ) { options.len = 10; }

	// don't show more than 25% of the string, and show no more than a max of 6;
	if ((options.keep / str.length) > .25 || str.length <= 6) { options.keep = Math.min(Math.ceil(str.length * .25), 6); }

	// we allow any length greater than padding of 4
	if ( options.keep + 4 > options.len ) { options.len = options.keep + 4; }

	return str.slice(-options.keep).padStart(options.len, options.char);
};

const SANITIZE_MAX_INPUT_LENGTH = 200000; // Adjustable

const sanitizeInput = function (strObj) {

	if (typeof strObj !== 'string') {
		throw new Error('Invalid input');
	}

	// Early length check to prevent ReDoS
	if (strObj.length > SANITIZE_MAX_INPUT_LENGTH) {
		let trunc = strObj.substring(0, SANITIZE_MAX_INPUT_LENGTH);
		strObj = JSON.stringify({message: 'Input exceeds maximum allowed length', truncated_input: trunc});
	}

	return strObj;
}

/**
 * Given an object such as a Lambda event which may hold secret keys in the query string or 
 * Authorization headers, it will attempt to find and obfuscate them. It searches for any object keys,
 * string patterns that have 'key', 'secret', or 'token' in the label and obfuscates its value.
 * @param {Object} obj The object to sanitize
 * @returns {Object} A sanitized object
 */
const sanitize = function (obj) {

	let sanitizedObj = {};

	// If obj is already a string, convert it to an object
	if (typeof obj === 'string') {
		try {
			obj = JSON.parse(obj);
		} catch(e) {
			// If it's not JSON, wrap it in an object
			obj = { value: obj };
		}
	}
	
	try {

		// convert object to a string which is much easier to perform a search/replace on and we avoid changing original
		let strObj = JSON.stringify(obj);
		
		/**
		 * Find and replace secret values for secrets, keys, tokens, and authorization headers
		 * @param {string} strObj 
		 * @returns stringified object with secret values replaced (except arrays)
		 */
		const sanitizeRoundOne = function (strObj) {

			strObj = sanitizeInput(strObj);

			/* 
			This regex will produce 2 groups for each match. 
			Group 1 will have object key/values and = param value pairs from strings such as query strings.
			Group 2 will have authorization header keys 
			View/Edit this regex: https://regex101.com/r/IJp35p/3
			*/
			const regex1 = new RegExp(/(?:"?[a-z0-9_\-]{0,256}(?:key|secret|token)[a-z0-9_\-]{0,256}"?\s{0,10}(?::|=)\s{0,10}\"?(?!null|true|false)([a-z0-9+_:\.\-\/]{1,1024})|"Authorization":"[a-z0-9+:_\-\/]{1,1024}\s(.{1,1024}?(?<!\\)(?=")))/, "gi");
			//const _regex1 = new RegExp(/(?:"?[a-z0-9_\-]{0,256}(?:key|secret|token)[a-z0-9_\-]{0,256}"?\s*(?::|=)\s*\"?(?!null|true|false)([a-z0-9+_:\.\-\/]{1,1024})|"Authorization":"[a-z0-9+:_\-\/]{1,1024}\s([^"]{1,1024}))/, "gi");

			// find matches
			let matches = strObj.matchAll(regex1);

			/* 
			We will do a loop, sort, then another loop, 
			but we don't expect 100s of matches anyway.
			*/

			// simplify the array of matches
			let matchList = [];
			for (const match of matches) {
				let segment = match[0];
				let secret = (match[1] !== undefined) ? match[1] : match[2]; // we only expect a result in Group 1 or Group 2, not both
				matchList.push({ segment, secret});
			}
		
			// sort so we are replacing the largest strings first
			matchList.sort(function (a, b) {
				return b.segment.length - a.segment.length;
			});
		
			// Perform replacecements
			for (const match of matchList) {
		
				/* 
				Determine if we should obfuscate as string or number 
				If we have an object such as: { pin:37832481234 }
				We will get a JSON parse error if we replace a number as *****1234
				So we need to replace it as a number such as 99999991234 so that
				when it parses from a string back to an object it looks like: { pin:99999991234 }
				However, we want to treat strings as strings:
				{ pin:"3783281234" } => { pin:"**********1234" }
				*/

				// see if character right before secret is : (stringify will place a number right after : without quotes, and we'll ignore =)
				let obf = (match.segment.charAt(match.segment.length - match.secret.length-1) === ':') 
					? obfuscate(match.secret, {char: 9}) // pad with 9
					: obfuscate(match.secret); // pad normally
		
				/* 
				2 steps. Replace secret in match, then replace match in strObj
				This ensures we keep the stringified object true to form for 
				converting back to obj
				*/
				let str = match.segment.replace(match.secret, obf); // replace secret in match
				strObj = strObj.replace(match.segment, str); // find the old match and replace it with the new one

			}

			return strObj;
		};
		
		/**
		 * Find secret, key, and token arrays in stringified object
		 * @param {string} strObj 
		 * @returns stringified object with array of secrets replaced
		 */
		const sanitizeRoundTwo = function(strObj) {

			strObj = sanitizeInput(strObj);

			/*
			This regex will grab object keys matching the key|secret|token names which have arrays 
			https://regex101.com/r/dFNu4x/3
			*/
			const regex2 = new RegExp(/\"[a-z0-9_\-]{0,256}(?:key|secret|token)[a-z0-9_\-]{0,256}\":\[([a-z0-9+_:\.\-\/\",]{1,1024})\]/, "gi");
			const regex3 = new RegExp(/[^,\"]{1,1024}/, "gi");

			// find matches
			let arrayMatches = strObj.matchAll(regex2);

			// simplify the array of matches
			let matchList2 = [];
			for (const match of arrayMatches) {
				let segment = match[0];
				let secrets = match[1];
				matchList2.push({ segment, secrets});
			}

			// sort so we are replacing the largest strings first
			matchList2.sort(function (a, b) {
				return b.segment.length - a.segment.length;
			});

			for (const match of matchList2) {
				let secrets = match.secrets.matchAll(regex3);
				let list = [];
				for (const secret of secrets) {
					list.push(obfuscate(secret[0]));
				}
				let csv = `"${list.join('","')}"`;
				let str = match.segment.replace(match.secrets, csv);
				strObj = strObj.replace(match.segment, str);
			};

			return strObj;
		};
		
		// convert back to object
		sanitizedObj = JSON.parse(sanitizeRoundTwo(sanitizeRoundOne(strObj)));

	} catch (error) {
		//DebugAndLog.error(`Error sanitizing object. Skipping: ${error.message}`, error.stack);
		sanitizedObj = {"message": "Error sanitizing object"};
	}
		
	return sanitizedObj;
};

export { obfuscate as obfuscateV141, sanitize as sanitizeV141 };
