# 知识库主备同步

主站继续通过 `activate-research-library.py` 发布。主站导出已验收的当前版本及发布记录列出的最多五个回滚版本。备站提供本地静态文件，主站或传输链路暂时中断时，备站继续提供最后一次验收通过的内容。

两端把同一个已推送 Git 提交中的 `scripts/activate-research-library.py` 和 `scripts/sync-research-standby.py` 安装在同一目录。以下命令由双环境同步服务调用。备站的站点路径应使用实际 Nginx 配置解析到的宿主目录，Nginx 进程须能访问备份根的物理路径。

```sh
# 主站
python3 sync-research-standby.py export \
  --root /data/research-library-publisher \
  --exchange /data/ai-stock-standby-export/knowledge

# 备站。在整批只读拉取成功后执行；此处两个变量由站点配置提供。
python3 sync-research-standby.py apply \
  --root /data/research-library-standby --web "$KNOWLEDGE_WEB" \
  --base-url "$STANDBY_HTTP_ORIGIN" --exchange "$RECEIVED_EXPORT/knowledge"

# 备站验收。逐文件比对实际服务版本及其回滚点，核对 HTTP 目录和页面脚本。
python3 sync-research-standby.py verify \
  --root /data/research-library-standby --web "$KNOWLEDGE_WEB" \
  --base-url "$STANDBY_HTTP_ORIGIN" --exchange "$RECEIVED_EXPORT/knowledge"
```

导出目录包含 `current.json`、每个版本的文件清单及按 SHA-256 去重的文件。只读拉取应在暂存区完成后再执行 `apply`。主站在更新最终指针时短暂获取发布锁。备站对新文件做独立拷贝，对已核验的本机文件使用硬链接，在切换后校验 HTTP 内容。验收失败会恢复原入口，下次同步可重新执行。

备站已有旧知识库时，接收任务可在持有同步锁期间先拉取 `current.json` 和六份版本清单到临时目录，再执行 `preseed --metadata "$MANIFEST_DIR" --exchange "$RECEIVED_EXPORT/knowledge" --web "$KNOWLEDGE_WEB"`。预填逐路径核对文件 SHA-256，在专属网络接收区创建独立文件副本。后续 rsync 使用 `--checksum`，仅补齐未匹配的对象。预填不会切换站点入口或写入接收区的发布指针。

首次接入保留原站点入口，返回值 `bootstrap_backup` 给出其位置。原入口为符号链接时，备机也会在专属根的 `before-sync` 留存原内容。备站只回收专属根 `releases` 下退出主站保留清单的历史副本。正式迁移时先完成双端验收并冻结原发布端，再停止备机接收任务，让发布入口指向新主站；迁移前保持单一内容发布端。
