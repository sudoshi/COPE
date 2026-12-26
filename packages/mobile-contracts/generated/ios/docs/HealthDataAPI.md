# HealthDataAPI

All URIs are relative to *http://localhost:3000*

Method | HTTP request | Description
------------- | ------------- | -------------
[**apiV1HealthDataMeGet**](HealthDataAPI.md#apiv1healthdatameget) | **GET** /api/v1/health-data/me | Get last 30 patient-local days of passive health snapshots
[**apiV1HealthDataSyncPost**](HealthDataAPI.md#apiv1healthdatasyncpost) | **POST** /api/v1/health-data/sync | Batch upsert opt-in passive health snapshots (HealthKit / Health Connect)


# **apiV1HealthDataMeGet**
```swift
    open class func apiV1HealthDataMeGet(completion: @escaping (_ data: ApiV1HealthDataMeGet200Response?, _ error: Error?) -> Void)
```

Get last 30 patient-local days of passive health snapshots

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI


// Get last 30 patient-local days of passive health snapshots
HealthDataAPI.apiV1HealthDataMeGet() { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters
This endpoint does not need any parameter.

### Return type

[**ApiV1HealthDataMeGet200Response**](ApiV1HealthDataMeGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **apiV1HealthDataSyncPost**
```swift
    open class func apiV1HealthDataSyncPost(apiV1HealthDataSyncPostRequest: ApiV1HealthDataSyncPostRequest, completion: @escaping (_ data: ApiV1HealthDataSyncPost200Response?, _ error: Error?) -> Void)
```

Batch upsert opt-in passive health snapshots (HealthKit / Health Connect)

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let apiV1HealthDataSyncPostRequest = _api_v1_health_data_sync_post_request(snapshots: [_api_v1_health_data_sync_post_request_snapshots_inner(snapshotDate: "snapshotDate_example", source: "source_example", stepCount: 123, activeCalories: 123, restingHr: 123, hrvMs: 123, sleepHours: 123, sleepDeepPct: 123, sleepRemPct: 123, o2Saturation: 123)]) // ApiV1HealthDataSyncPostRequest | 

// Batch upsert opt-in passive health snapshots (HealthKit / Health Connect)
HealthDataAPI.apiV1HealthDataSyncPost(apiV1HealthDataSyncPostRequest: apiV1HealthDataSyncPostRequest) { (response, error) in
    guard error == nil else {
        print(error)
        return
    }

    if (response) {
        dump(response)
    }
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **apiV1HealthDataSyncPostRequest** | [**ApiV1HealthDataSyncPostRequest**](ApiV1HealthDataSyncPostRequest.md) |  | 

### Return type

[**ApiV1HealthDataSyncPost200Response**](ApiV1HealthDataSyncPost200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

