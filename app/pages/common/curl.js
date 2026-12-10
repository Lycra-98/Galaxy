// webpack 时代靠 ProvidePlugin 注入全局 axios，Vite 没有等价物，必须显式 import
import axios from 'axios';
// Vite 的 dev 走原生 ESM，CJS 的 require 会直接报 "require is not defined"
import md5 from 'md5';
import { ElMessage } from 'element-plus';

/**
 * 前端封装的 curl 方法
 * @params options 请求参数
 */
const curl = ({
	url, // 请求地址
	method = 'post', // 请求方法
	headers = {}, // 请求头
	query = {}, // url query
	data = {}, // post body
	responseType = 'json', // response data type
	timeout = 60000, // timeout
	errorMessage = '网络异常'
}) => {
	// 接口签名处理(让接口变动态)
	const signKey = 'klx05hb3n1c9ujp8uhxbs2ikkiowp212';
	const st = Date.now();

	const dtoHeaders = {
		...headers,
		s_t: st,
		s_sign: md5(`${signKey}_${st}`)
	}
	if (url.indexOf('/api/proj/') > -1 && window.projKey) {
		dtoHeaders.proj_key = window.projKey;
	}

	// 构造请求参数 (把参数转换为 axios 参数)
	const ajaxStting = {
		url,
		method,
		params: query,
		data,
		responseType,
		timeout,
		headers: dtoHeaders
	};

	return axios.request(ajaxStting).then((response) => {
		const resData = response.data || {};

		// 后端API返回格式
		const { success } = resData;

		// 失败
		if (!success) {
			const { message, code } = resData;

			/*
			 * 提示文案的选取规则（改过一次，原因写在下面）：
			 *
			 * 442 / 445 / 446 属于「请求本身不合法」，服务端的 message 是 ajv 的
			 * 技术文案（`data.proj_key should be string`），对用户没意义，
			 * 所以这三类保留固定友好文案。
			 *
			 * 其余业务码（40001 账号已存在、40002 不能删自己、40101 密码错、
			 * 40102 账号停用、40401 记录不存在…）服务端的 message **本身就是**
			 * 给用户看的中文原因，必须原样展示。
			 *
			 * ⚠️ 历史坑：早期版本只对 50000 用 message，其它一律弹 errorMessage
			 * （默认「网络异常」）。结果「账号已存在: zhangsan」被显示成「网络异常」，
			 * 用户完全看不出为什么失败。所以这里的兜底是
			 *   固定友好文案 → 服务端 message → 调用方 errorMessage
			 */
			if (code === 40100) {
				// 登录态失效：提示后回登录页，带上当前地址以便登录后跳回
				ElMessage.error(message || '未登录或登录已过期');
				console.warn(`[curl] ${url} → ${code} ${message}`);

				const redirect = encodeURIComponent(location.pathname + location.search);
				location.replace(`/view/login?redirect=${redirect}`);

				return Promise.resolve({ success, code, message });
			}

			const fixedText = code === 442 ? '请求参数异常'
				: code === 445 ? '请求不合法'
					: code === 446 ? '缺少项目必要参数'
						: null;

			ElMessage.error(fixedText || message || errorMessage);

			// 业务失败是预期内的结果，用 warn 而不是 error ——
			// 否则控制台里「正常业务失败」和「真正的代码异常」混在一起，无法区分
			console.warn(`[curl] ${url} → ${code} ${message}`);

			return Promise.resolve({ success, code, message });
		}

		// 成功
		const { data, metadata } = resData;
		return Promise.resolve({ success, data, metadata });
	}).catch((error) => {
		const { message } = error;

		if (message.match(/timeout/)) {
			return Promise.resolve({
				message: 'Request Timeout',
				code: 504
			})
		}

		return Promise.resolve(error);
	});
}

export default curl;