<template>
	<el-config-provider :locale="zhCn">
		<header-view :proj-name="projName" @menu-select="onMenuSelect">
			<template #main-content>
				<router-view></router-view>
			</template>
		</header-view>
	</el-config-provider>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import HeaderView from './complex-view/header-view/header-view.vue';
import $curl from '$elpisCommon/curl.js';
import { useMenuStore } from '$elpisStore/menu.js';
import { useProjectStore } from '$elpisStore/project.js';

const router = useRouter();
const route = useRoute();
const menuStore = useMenuStore();
const projectStore = useProjectStore();

/**
 * 解析要展示的项目标识。
 *
 * 来源优先级：路由 query → 模板注入的 window.projKey。
 * 为什么不只读 route.query：
 *   直接访问 /view/dashboard（不带 ?proj_key=）时 query 为空，
 *   而 /api/project 的 proj_key 是**必填**（1.0 的 router-schema 就是 required），
 *   贸然请求会拿到 442 并在控制台留一条 error。
 *
 * 所以先判空，再由 onMounted 决定「补一次带 proj_key 的跳转」还是「不发请求」。
 */
function resolveProjKey() {
	return route.query.proj_key || window.projKey || '';
}

onMounted(async () => {
	await getProjectList();

	let projKey = resolveProjKey();

	// 没有 proj_key：回退到列表第一个项目。
	// 注意这里**不能**「只 router.replace 然后 return」——
	// 同一条路由上 replace 不会重新挂载组件，onMounted 不会再跑，
	// 结果就是地址栏有了 proj_key、页面却还是空的。
	// 所以用解析出来的 key 直接加载，replace 只是为了把地址栏补成一致。
	if (!projKey) {
		projKey = projectStore.projectList?.[0]?.key || '';
		if (!projKey) {
			// 连项目都没有（后端无数据）：不发请求，避免无意义的 442
			return;
		}
		router.replace({
			path: route.path,
			query: { ...route.query, proj_key: projKey }
		});
	}

	await getProjectConfig(projKey);
});

const projName = ref('');

/**
 * 请求 /api/project/list，缓存到 project-store，供右上角的项目切换下拉使用。
 *
 * ⚠️ 这里**不能**传 proj_key。
 *
 * 原因在 service 的语义上（1.0 就是这样，getList 逐条照搬）：
 *   getList({ projKey }) 对每个模型做「该模型下没有这个 key 就整个跳过」，
 *   所以 `?proj_key=demo` 只会回 demo 那一个项目。
 * 而 header-view 只在 `projectList.length > 1` 时才渲染下拉菜单 ——
 * 结果就是：一旦带着 proj_key 进入页面，列表只剩当前项目，切换器自己消失，
 * 到了 Agent 实验室就再也切不回商品中心（反之亦然）。
 *
 * 列表接口的职责是"列出所有可切换的项目"，与"当前是哪个项目"无关；
 * 当前项目的配置由下面的 getProjectConfig(projKey) 单独取。
 */
async function getProjectList() {
	const res = await $curl({
		method: 'get',
		url: '/api/project/list'
	});

	if (!res || !res.success || !res.data) {
		return;
	}

	projectStore.setProjectList(res.data);
}

// 请求 /api/project 接口，并缓存到 menu-store 中
// projKey 由调用方传入（onMounted 可能用的是「列表第一个项目」这种回退值，
// 而不是 route.query 里的原值），传参比再读一次路由更可靠。
async function getProjectConfig(projKey = resolveProjKey()) {
	if (!projKey) {
		return;
	}

	const res = await $curl({
		method: 'get',
		url: '/api/project',
		query: {
			proj_key: projKey,
		}
	});

	if (!res || !res.success || !res.data) {
		return;
	}

	const { name, menu } = res.data;

	projName.value = name;

	menuStore.setMenuList(menu);
}

// 点击菜单回调方法
const onMenuSelect = function(menuItem) {
	const { moduleType, key, customConfig } = menuItem;

	// 如果是当前页面，不处理
	if (key === route.query.key) { return; }

	const pathMap = {
		sider: '/sider',
		iframe: '/iframe',
		schema: '/schema',
		custom: customConfig?.path
	}

	router.push({
		path: `/view/dashboard${pathMap[moduleType]}`,
		query: {
			key,
			proj_key: resolveProjKey()
		}
	})
}
</script>

<style lang="less" scoped>
:deep(.el-main) {
	padding: 0;
}
</style>
