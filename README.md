# 仓库库位看板

员工打开链接就能用，不用账号。网页放在 GitHub Pages，库存放在 Supabase，这里不放任何库存数据和密钥。

1. Supabase：新建项目，在 SQL Editor 运行 `setup.sql`，结果里有两个链接结尾：staff（员工）和 admin（管理员）。
2. `config.js`：填项目地址和 publishable key。
3. GitHub：打开 Settings → Pages，选 main 分支。
4. 链接 = 网页地址 + 链接结尾。管理员链接可以更新库存，员工链接不能。

换掉泄露的链接：在 SQL Editor 运行
`delete from public.wh_keys where role = 'staff';` 再运行一次 `setup.sql`，会生成新的员工链接。
