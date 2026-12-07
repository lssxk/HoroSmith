package com.horosmith.host

/**
 * 安装桥桩（ADR-08 / V0.7）：本阶段只留协议位置，不实现任何传输、不新增权限。
 * 页面调用 install.* 时一律回 NOT_IMPLEMENTED（不是崩溃）。
 */
object InstallBridge {
    const val NOT_IMPLEMENTED = "NOT_IMPLEMENTED"
    fun request(): String = NOT_IMPLEMENTED
}
