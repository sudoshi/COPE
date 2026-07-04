# SyncApi

All URIs are relative to *http://localhost:3000*

| Method | HTTP request | Description |
| ------------- | ------------- | ------------- |
| [**apiV1SyncPullGet**](SyncApi.md#apiV1SyncPullGet) | **GET** /api/v1/sync/pull | Pull WatermelonDB-compatible offline changes |
| [**apiV1SyncPushPost**](SyncApi.md#apiV1SyncPushPost) | **POST** /api/v1/sync/push | Push WatermelonDB-compatible offline changes |


<a id="apiV1SyncPullGet"></a>
# **apiV1SyncPullGet**
> ApiV1SyncPullGet200Response apiV1SyncPullGet(lastPulledAt, schemaVersion, migration)

Pull WatermelonDB-compatible offline changes

### Example
```kotlin
// Import classes:
//import app.cope.contracts.infrastructure.*
//import app.cope.contracts.models.*

val apiInstance = SyncApi()
val lastPulledAt : kotlin.String = lastPulledAt_example // kotlin.String | 
val schemaVersion : kotlin.String = schemaVersion_example // kotlin.String | 
val migration : kotlin.String = migration_example // kotlin.String | 
try {
    val result : ApiV1SyncPullGet200Response = apiInstance.apiV1SyncPullGet(lastPulledAt, schemaVersion, migration)
    println(result)
} catch (e: ClientException) {
    println("4xx response calling SyncApi#apiV1SyncPullGet")
    e.printStackTrace()
} catch (e: ServerException) {
    println("5xx response calling SyncApi#apiV1SyncPullGet")
    e.printStackTrace()
}
```

### Parameters
| **lastPulledAt** | **kotlin.String**|  | [optional] |
| **schemaVersion** | **kotlin.String**|  | [optional] |
| Name | Type | Description  | Notes |
| ------------- | ------------- | ------------- | ------------- |
| **migration** | **kotlin.String**|  | [optional] |

### Return type

[**ApiV1SyncPullGet200Response**](ApiV1SyncPullGet200Response.md)

### Authorization


Configure bearerAuth statically:
```kotlin
ApiClient.accessToken = ""
```
Configure bearerAuth dynamically:
```kotlin
apiInstance.accessTokenProvider = { "" }
```

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

<a id="apiV1SyncPushPost"></a>
# **apiV1SyncPushPost**
> ApiV1SyncPushPost200Response apiV1SyncPushPost(apiV1SyncPushPostRequest)

Push WatermelonDB-compatible offline changes

### Example
```kotlin
// Import classes:
//import app.cope.contracts.infrastructure.*
//import app.cope.contracts.models.*

val apiInstance = SyncApi()
val apiV1SyncPushPostRequest : ApiV1SyncPushPostRequest =  // ApiV1SyncPushPostRequest | 
try {
    val result : ApiV1SyncPushPost200Response = apiInstance.apiV1SyncPushPost(apiV1SyncPushPostRequest)
    println(result)
} catch (e: ClientException) {
    println("4xx response calling SyncApi#apiV1SyncPushPost")
    e.printStackTrace()
} catch (e: ServerException) {
    println("5xx response calling SyncApi#apiV1SyncPushPost")
    e.printStackTrace()
}
```

### Parameters
| Name | Type | Description  | Notes |
| ------------- | ------------- | ------------- | ------------- |
| **apiV1SyncPushPostRequest** | [**ApiV1SyncPushPostRequest**](ApiV1SyncPushPostRequest.md)|  | |

### Return type

[**ApiV1SyncPushPost200Response**](ApiV1SyncPushPost200Response.md)

### Authorization


Configure bearerAuth statically:
```kotlin
ApiClient.accessToken = ""
```
Configure bearerAuth dynamically:
```kotlin
apiInstance.accessTokenProvider = { "" }
```

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

