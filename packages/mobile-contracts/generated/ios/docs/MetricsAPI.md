# MetricsAPI

All URIs are relative to *http://localhost:3000*

Method | HTTP request | Description
------------- | ------------- | -------------
[**apiV1MetricsStickinessEventPost**](MetricsAPI.md#apiv1metricsstickinesseventpost) | **POST** /api/v1/metrics/stickiness/event | Record a zero-PHI patient product stickiness event


# **apiV1MetricsStickinessEventPost**
```swift
    open class func apiV1MetricsStickinessEventPost(apiV1MetricsStickinessEventPostRequest: ApiV1MetricsStickinessEventPostRequest, completion: @escaping (_ data: ApiV1MetricsStickinessEventPost202Response?, _ error: Error?) -> Void)
```

Record a zero-PHI patient product stickiness event

### Example
```swift
// The following code samples are still beta. For any issue, please report via http://github.com/OpenAPITools/openapi-generator/issues/new
import COPEOpenAPI

let apiV1MetricsStickinessEventPostRequest = _api_v1_metrics_stickiness_event_post_request(eventType: "eventType_example", checkInMode: "checkInMode_example", durationMs: 123) // ApiV1MetricsStickinessEventPostRequest | 

// Record a zero-PHI patient product stickiness event
MetricsAPI.apiV1MetricsStickinessEventPost(apiV1MetricsStickinessEventPostRequest: apiV1MetricsStickinessEventPostRequest) { (response, error) in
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
 **apiV1MetricsStickinessEventPostRequest** | [**ApiV1MetricsStickinessEventPostRequest**](ApiV1MetricsStickinessEventPostRequest.md) |  | 

### Return type

[**ApiV1MetricsStickinessEventPost202Response**](ApiV1MetricsStickinessEventPost202Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

