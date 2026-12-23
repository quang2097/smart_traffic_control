# Import a Traffic Lab configuration

1. In the submodule's Traffic Lab application, open **Configuration** and save a complete `.traffic` configuration. Choose **Include policy weights** if enabled AI control should travel with the file.
2. In Smart Traffic, open **Thử nghiệm → Mô phỏng giao thông → Nhập cấu hình .traffic**.
3. Select the file, choose whether to load its embedded model, and click **Nạp cấu hình**.
4. Review the map/network/light counts and press **Phát**. Loading starts a fresh paused run at the imported seed.

The importer reads the actual `TRAFFIC_SETUP` version 1 archive used by `Traffic_Simulation`, including entry checksums. It converts embedded map tiles into the same Traffic PNG palette used by the Native engine, passes the road/lane network and signal files through unchanged, and binds saved groups by signal identity in the Native runtime's sorted order. Original map or machine paths are not needed.

Corrupt or unsupported files are rejected. Native geometry/model validation must succeed before the current run is replaced; an unsuccessful import preserves the current scenario.

The import panel displays the underlying failure directly. The served website's image policy allows the temporary `blob:` URL used to decode an imported PNG; this is required on `localhost:3000` as well as the Vite development page. After updating this server policy, restart the backend and reload the page.

If a configuration from a newer Traffic Lab build reports **Invalid node network**, update the initialized submodule and rebuild the engine with `npm --prefix Simulation run build`. Restart the backend or local companion, then import again. `Start-Demo.ps1` checks the complete Native source fingerprint and rebuilds outdated engines automatically. Road networks are passed through with their version and arrival-removal settings intact.

## Restored content

- Map pixels and physical scale, roads, lanes, nodes, authored connections and signals.
- Signal identities, groups and timing stored in the signal file.
- Supported seed/population/duration, queue-camera ranges and cutoffs, arrival-rate bounds, group order, control timers and open-junction removal settings.
- Enabled bundled TorchScript/ONNX weights and compatible metadata, when model loading is selected. The existing runtime validates model compatibility and restores its contract settings.

Traffic Lab's editor/view preferences, vehicle class distributions, recording/training settings, external interpreters and output locations are not restored by the web runtime. This importer uses the current Native engine.

## Limits

Configurations are limited to 128 MB. Maps must fit within 4096 × 4096 pixels and 16 million cells; the converted PNG is limited to 12 MB. Networks are limited to 2 MB, 20,000 nodes and 50,000 connections. Signals are limited to 1 MB and 1,024 lights, with up to 64 runtime groups. Existing runtime limits, including 1,000 active vehicles, still apply; unsupported values produce an error.

Models are limited to 100 MB and metadata to 70 KB. A saved model path is not fetched from the original machine. Export with weights included, select a model through the existing advanced file controls, or deselect model loading to inspect the layout with fixed timings. ONNX external-data companion files are not supported by the web importer. Load model files only from trusted sources.

The existing advanced PNG + `.nodes` + `.signals` import remains available.
