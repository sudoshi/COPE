
# ApiV1AssessmentsPost201ResponseData

## Properties
| Name | Type | Description | Notes |
| ------------ | ------------- | ------------- | ------------- |
| **id** | [**java.util.UUID**](java.util.UUID.md) |  |  [optional] |
| **scale** | [**inline**](#Scale) |  |  [optional] |
| **score** | **kotlin.Int** |  |  [optional] |
| **completedAt** | [**java.time.OffsetDateTime**](java.time.OffsetDateTime.md) |  |  [optional] |
| **loincCode** | **kotlin.String** |  |  [optional] |
| **scoreVerified** | **kotlin.Boolean** |  |  [optional] |
| **requestFulfilled** | **kotlin.Boolean** |  |  [optional] |
| **severityBand** | **kotlin.String** |  |  [optional] |
| **flags** | [**ApiV1AssessmentsPost201ResponseDataFlags**](ApiV1AssessmentsPost201ResponseDataFlags.md) |  |  [optional] |


<a id="Scale"></a>
## Enum: scale
| Name | Value |
| ---- | ----- |
| scale | PHQ-9, GAD-7, ASRM, ISI, C-SSRS, WHODAS, QIDS-SR |



